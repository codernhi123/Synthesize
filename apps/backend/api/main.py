"""
Synthesize backend: stores captures, runs the ingestion pipeline in-process,
and answers questions over a workspace with citations.

Run from the repo root:  uvicorn apps.backend.api.main:app --reload --port 8000
"""

from __future__ import annotations

import asyncio
import logging
from contextlib import asynccontextmanager
from typing import Optional
from uuid import UUID

import httpx
from fastapi import FastAPI, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from pgvector.psycopg import register_vector_async
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row
from psycopg_pool import AsyncConnectionPool

from ..RAG.pipeline.ingestion import IngestionModule, JSONPackage, OpenAIEmbedder
from ..settings import DEFAULT_WORKSPACE_ID, Settings
from . import repository
from .errors import ApiError, install_error_handlers
from .rag import OpenAIChatClient, answer_question
from .schemas import (
    Capture,
    ChatRequest,
    ChatResponse,
    CreateCaptureRequest,
    CreateCaptureResponse,
    HealthResponse,
    ListCapturesResponse,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("synthesize.api")


def capture_package(capture: dict) -> JSONPackage:
    """What gets embedded for a capture: title, text, note and tags."""
    parts = [capture["title"], capture["excerpt"]]
    if capture["note"]:
        parts.append(f"Note: {capture['note']}")
    if capture["tags"]:
        parts.append("Tags: " + ", ".join(capture["tags"]))
    return JSONPackage(
        doc_id=str(capture["id"]),
        workspace_id=str(capture["workspace_id"]),
        content="\n\n".join(part for part in parts if part),
        source_url=capture["url"],
        title=capture["title"],
        metadata={"capture_type": capture["capture_type"], "tags": capture["tags"]},
        content_type="text",
    )


def create_app(
    settings: Optional[Settings] = None,
    openai_transport: Optional[httpx.AsyncBaseTransport] = None,
    ingestion_retry_delay: float = 5.0,
    failed_sweep_interval: float = 600.0,
) -> FastAPI:
    """
    openai_transport: replaces the network for OpenAI calls (tests).
    ingestion_retry_delay: seconds between retries of failed chunks.
    failed_sweep_interval: seconds between re-queues of captures whose indexing
        failed (e.g. during an OpenAI outage).
    """
    settings = settings or Settings.from_env()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        pool = AsyncConnectionPool(
            make_conninfo(**settings.db_params),
            min_size=1,
            max_size=10,
            timeout=5,
            kwargs={"autocommit": True, "row_factory": dict_row},
            configure=register_vector_async,
            open=False,
        )
        await pool.open(wait=False)
        app.state.pool = pool
        app.state.embedder = None
        app.state.chat = None
        app.state.ingestion = None
        app.state.sweep = None

        if settings.openai_api_key:
            embedder = OpenAIEmbedder(
                api_key=settings.openai_api_key,
                model=settings.embedding_model,
                base_url=settings.openai_base_url,
                transport=openai_transport,
            )

            async def on_document_done(doc_id: str, succeeded: bool, detail: Optional[str]):
                async with pool.connection() as conn:
                    await repository.set_capture_status(
                        conn, doc_id, "indexed" if succeeded else "failed", detail
                    )

            ingestion = IngestionModule(
                db_params=settings.db_params,
                openai_api_key=settings.openai_api_key,
                embedder=embedder,
                on_document_done=on_document_done,
                error_retry_delay=ingestion_retry_delay,
                # Lock the capture row so a concurrent delete cannot leave chunks behind.
                parent_exists_sql="SELECT 1 FROM captures WHERE id = %s::uuid FOR KEY SHARE",
            )
            await ingestion.start()
            app.state.embedder = embedder
            app.state.ingestion = ingestion
            app.state.chat = OpenAIChatClient(
                api_key=settings.openai_api_key,
                model=settings.chat_model,
                base_url=settings.openai_base_url,
                transport=openai_transport,
            )

            async def requeue(statuses: tuple[str, ...]) -> None:
                try:
                    async with pool.connection() as conn:
                        retry = await repository.claim_unindexed_captures(conn, statuses)
                    for capture in retry:
                        ingestion.enqueue_package(capture_package(capture))
                    if retry:
                        logger.info("Re-queued %d unindexed captures", len(retry))
                except Exception:
                    logger.exception("Could not re-queue unindexed captures")

            async def sweep_failed() -> None:
                while True:
                    await asyncio.sleep(failed_sweep_interval)
                    await requeue(("failed",))

            # At startup also pick up captures saved while the key was missing or
            # still pending at shutdown; while running, only failed ones (pending
            # ones are already in the queue).
            await requeue(("pending", "failed"))
            app.state.sweep = asyncio.create_task(sweep_failed(), name="failed-capture-sweep")
        else:
            logger.warning(
                "OPENAI_API_KEY is not set: captures are stored but not indexed, "
                "and /chat is unavailable."
            )

        try:
            yield
        finally:
            if app.state.sweep:
                app.state.sweep.cancel()
            if app.state.ingestion:
                await app.state.ingestion.stop()
            await pool.close()

    app = FastAPI(title="Synthesize backend", version="0.1.0", lifespan=lifespan)
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=settings.cors_origin_regex,
        allow_methods=["GET", "POST", "DELETE"],
        allow_headers=["Content-Type"],
    )
    install_error_handlers(app)

    def pool_of(request: Request) -> AsyncConnectionPool:
        return request.app.state.pool

    @app.get("/health", response_model=HealthResponse)
    async def health(request: Request):
        try:
            async with pool_of(request).connection(timeout=2) as conn:
                await conn.execute("SELECT 1")
            database = True
        except Exception:
            database = False
        return HealthResponse(ok=database, database=database)

    @app.post("/captures", status_code=201, response_model=CreateCaptureResponse)
    async def create_capture(body: CreateCaptureRequest, request: Request):
        if not body.excerpt and not body.note:
            raise ApiError(
                422, "validation_error", "Some fields need attention.",
                {"excerpt": "Add captured text or a note."},
            )

        async with pool_of(request).connection() as conn:
            if not await repository.workspace_exists(conn, body.workspace_id):
                raise ApiError(404, "workspace_not_found", "That workspace does not exist.")
            row = await repository.insert_capture(conn, body)

        ingestion: Optional[IngestionModule] = request.app.state.ingestion
        if ingestion:
            ingestion.enqueue_package(capture_package(row))

        return CreateCaptureResponse(capture=Capture.model_validate(row))

    @app.get("/captures", response_model=ListCapturesResponse)
    async def list_captures(
        request: Request,
        workspace_id: UUID = Query(UUID(DEFAULT_WORKSPACE_ID), alias="workspaceId"),
        limit: int = Query(100, ge=1, le=500),
    ):
        async with pool_of(request).connection() as conn:
            rows = await repository.list_captures(conn, workspace_id, limit)
        return ListCapturesResponse(captures=[Capture.model_validate(row) for row in rows])

    @app.get("/captures/{capture_id}", response_model=CreateCaptureResponse)
    async def get_capture(capture_id: UUID, request: Request):
        async with pool_of(request).connection() as conn:
            row = await repository.get_capture(conn, capture_id)
        if row is None:
            raise ApiError(404, "capture_not_found", "That capture does not exist.")
        return CreateCaptureResponse(capture=Capture.model_validate(row))

    @app.delete("/captures/{capture_id}", status_code=204)
    async def delete_capture(capture_id: UUID, request: Request):
        async with pool_of(request).connection() as conn:
            deleted = await repository.delete_capture(conn, capture_id)
        if not deleted:
            raise ApiError(404, "capture_not_found", "That capture does not exist.")
        return Response(status_code=204)

    @app.post("/chat", response_model=ChatResponse)
    async def chat(body: ChatRequest, request: Request):
        state = request.app.state
        if state.chat is None or state.embedder is None:
            raise ApiError(
                503, "ai_unavailable",
                "Chat is not configured. Set OPENAI_API_KEY on the backend.",
            )
        return await answer_question(
            pool_of(request), state.embedder, state.chat,
            body.workspace_id, body.question, body.history,
        )

    return app


app = create_app()

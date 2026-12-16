"""Retrieval-augmented answers over a workspace's captures, with [n] citations."""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from typing import Optional
from uuid import UUID

import httpx
from psycopg_pool import AsyncConnectionPool

from ..RAG.pipeline.ingestion import OpenAIEmbedder
from . import repository
from .errors import ApiError
from .schemas import ChatResponse, ChatSource, ChatTurn

TOP_K_CHUNKS = 12
MAX_SOURCES = 6
MAX_CHUNKS_PER_SOURCE = 3
CHUNK_CHARS_IN_PROMPT = 1_500
SNIPPET_CHARS = 280

SYSTEM_PROMPT = """You are Synthesize, a research assistant for a team's shared knowledge base.
Answer the question using only the numbered sources provided with it.
Cite every claim with its source number in square brackets, like [1] or [2][3].
If the sources do not contain the answer, say so plainly and suggest what to capture next.
Be concise: short paragraphs or a bulleted list. Do not invent sources or URLs."""

NO_SOURCES_ANSWER = (
    "There are no indexed captures in this workspace yet, so I have nothing to cite. "
    "Highlight text on a web page and press Ctrl+Shift+Y (⌘+Shift+Y on Mac) to capture it, "
    "then ask again."
)

CITATION_PATTERN = re.compile(r"\[(\d{1,3})\]")


class OpenAIChatClient:
    def __init__(
        self,
        api_key: str,
        model: str,
        base_url: str = "https://api.openai.com/v1",
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ):
        self.api_key = api_key
        self.model = model
        self.base_url = base_url.rstrip("/")
        self._transport = transport

    async def complete(self, messages: list[dict[str, str]]) -> str:
        try:
            async with httpx.AsyncClient(timeout=90.0, transport=self._transport) as client:
                resp = await client.post(
                    f"{self.base_url}/chat/completions",
                    headers={"Authorization": f"Bearer {self.api_key}"},
                    json={"model": self.model, "messages": messages},
                )
                resp.raise_for_status()
        except httpx.HTTPStatusError as error:
            status = error.response.status_code
            message = (
                "OpenAI rejected the API key. Check OPENAI_API_KEY."
                if status in (401, 403)
                else f"The AI provider returned an error (HTTP {status})."
            )
            raise ApiError(502, "ai_error", message) from error
        except httpx.TransportError as error:
            raise ApiError(502, "ai_error", "Could not reach the AI provider.") from error

        content = resp.json()["choices"][0]["message"]["content"]
        return (content or "").strip()


@dataclass
class _Source:
    index: int
    capture_id: UUID
    title: str
    url: str
    site_name: Optional[str]
    chunks: list[str] = field(default_factory=list)


def _group_sources(rows: list[dict]) -> list[_Source]:
    """Collapse ranked chunks into ranked captures, numbered from 1."""
    sources: dict[UUID, _Source] = {}
    for row in rows:
        source = sources.get(row["capture_id"])
        if source is None:
            if len(sources) >= MAX_SOURCES:
                continue
            source = _Source(
                index=len(sources) + 1,
                capture_id=row["capture_id"],
                title=row["title"],
                url=row["url"],
                site_name=row["site_name"],
            )
            sources[row["capture_id"]] = source
        if len(source.chunks) < MAX_CHUNKS_PER_SOURCE:
            source.chunks.append(row["content"])
    return list(sources.values())


def _format_sources(sources: list[_Source]) -> str:
    blocks = []
    for source in sources:
        text = "\n…\n".join(chunk[:CHUNK_CHARS_IN_PROMPT] for chunk in source.chunks)
        blocks.append(f"[{source.index}] {source.title} ({source.url})\n{text}")
    return "\n\n".join(blocks)


def build_messages(
    question: str, history: list[ChatTurn], sources: list[_Source]
) -> list[dict[str, str]]:
    messages = [{"role": "system", "content": SYSTEM_PROMPT}]
    messages += [{"role": turn.role, "content": turn.content} for turn in history]
    messages.append({
        "role": "user",
        "content": f"Sources:\n\n{_format_sources(sources)}\n\nQuestion: {question}",
    })
    return messages


def _snippet(text: str, title: str) -> str:
    text = " ".join(text.split())
    # Indexed text starts with the capture title (see capture_package); the
    # source card already shows it.
    if text.startswith(title) and len(text) > len(title):
        text = text[len(title):].lstrip()
    if len(text) <= SNIPPET_CHARS:
        return text
    return text[:SNIPPET_CHARS].rsplit(" ", 1)[0] + "…"


def cited_indexes(answer: str) -> set[int]:
    return {int(match) for match in CITATION_PATTERN.findall(answer)}


def _retrieval_queries(question: str, history: list[ChatTurn]) -> list[str]:
    """
    The question itself first, so a change of topic wins; then the question with
    the previous one, so follow-ups like "tell me more about that" still find
    what the earlier turn was about.
    """
    previous = next((t.content for t in reversed(history) if t.role == "user"), "")
    return [question, f"{previous}\n{question}"] if previous else [question]


def _merge_ranked(result_lists: list[list[dict]], limit: int) -> list[dict]:
    """Earlier lists take precedence; each chunk appears once."""
    merged: list[dict] = []
    seen: set[tuple] = set()
    for rows in result_lists:
        for row in rows:
            key = (row["capture_id"], row["chunk_index"])
            if key not in seen:
                seen.add(key)
                merged.append(row)
    return merged[:limit]


async def answer_question(
    pool: AsyncConnectionPool,
    embedder: OpenAIEmbedder,
    chat: OpenAIChatClient,
    workspace_id: UUID,
    question: str,
    history: list[ChatTurn],
) -> ChatResponse:
    try:
        query_embeddings = await embedder.embed_batch(_retrieval_queries(question, history))
    except httpx.HTTPError as error:
        raise ApiError(502, "ai_error", "Could not embed the question.") from error

    async with pool.connection() as conn:
        results = [
            await repository.search_chunks(conn, workspace_id, embedding, TOP_K_CHUNKS)
            for embedding in query_embeddings
        ]
    rows = _merge_ranked(results, TOP_K_CHUNKS)

    sources = _group_sources(rows)
    if not sources:
        return ChatResponse(answer=NO_SOURCES_ANSWER, sources=[])

    answer = await chat.complete(build_messages(question, history, sources))
    cited = cited_indexes(answer)

    return ChatResponse(
        answer=answer,
        sources=[
            ChatSource(
                index=source.index,
                capture_id=source.capture_id,
                title=source.title,
                url=source.url,
                site_name=source.site_name,
                snippet=_snippet(source.chunks[0], source.title),
            )
            for source in sources
            if source.index in cited
        ],
    )

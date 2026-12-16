"""Chunks of a capture deleted mid-ingestion must not be stored."""

from __future__ import annotations

import asyncio

import psycopg

from apps.backend.RAG.pipeline.ingestion import PgVectorWriter
from apps.backend.settings import DEFAULT_WORKSPACE_ID

GUARD = "SELECT 1 FROM captures WHERE id = %s::uuid FOR KEY SHARE"
EMBEDDING = [1.0] + [0.0] * 1535


def _new_capture(db) -> str:
    row = db.execute(
        "INSERT INTO captures (workspace_id, title, url, excerpt, captured_at) "
        "VALUES (%s, 't', 'https://example.com', 'x', now()) RETURNING id::text",
        (DEFAULT_WORKSPACE_ID,),
    ).fetchone()
    return row[0]


def _chunks(db, doc_id: str) -> int:
    return db.execute("SELECT count(*) FROM doc_embedding WHERE doc_id = %s", (doc_id,)).fetchone()[0]


async def _insert(database: dict, doc_id: str) -> None:
    writer = PgVectorWriter(database, parent_exists_sql=GUARD)
    try:
        await writer.insert_chunk(DEFAULT_WORKSPACE_ID, doc_id, 0, "chunk", EMBEDDING, {})
    finally:
        await writer.close()


def test_insert_is_skipped_for_a_deleted_capture(database, db):
    doc_id = _new_capture(db)
    asyncio.run(_insert(database, doc_id))
    assert _chunks(db, doc_id) == 1

    other = _new_capture(db)
    db.execute("DELETE FROM captures WHERE id = %s::uuid", (other,))
    asyncio.run(_insert(database, other))
    assert _chunks(db, other) == 0


def test_insert_waits_for_a_concurrent_delete_and_then_skips(database, db):
    doc_id = _new_capture(db)

    async def scenario() -> None:
        deleter = await psycopg.AsyncConnection.connect(**database)
        try:
            # Same order as repository.delete_capture, transaction left open.
            await deleter.execute("DELETE FROM captures WHERE id = %s::uuid", (doc_id,))
            insert = asyncio.create_task(_insert(database, doc_id))
            await asyncio.sleep(0.5)
            assert not insert.done(), "insert should wait for the row lock"
            await deleter.execute("DELETE FROM doc_embedding WHERE doc_id = %s", (doc_id,))
            await deleter.commit()
            await asyncio.wait_for(insert, timeout=5)
        finally:
            await deleter.close()

    asyncio.run(scenario())
    assert _chunks(db, doc_id) == 0

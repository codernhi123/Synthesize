"""SQL for captures and retrieval. Connections use dict rows and autocommit."""

from __future__ import annotations

from typing import Any, Optional
from uuid import UUID

from pgvector import Vector
from psycopg import AsyncConnection

from .schemas import CreateCaptureRequest

CAPTURE_COLUMNS = """
    id, workspace_id, title, url, excerpt, note, tags, site_name,
    capture_type, captured_at, created_at, status
"""


async def workspace_exists(conn: AsyncConnection, workspace_id: UUID) -> bool:
    cur = await conn.execute("SELECT 1 FROM workspaces WHERE id = %s", (workspace_id,))
    return await cur.fetchone() is not None


async def insert_capture(conn: AsyncConnection, data: CreateCaptureRequest) -> dict[str, Any]:
    cur = await conn.execute(
        f"""
        INSERT INTO captures
            (workspace_id, title, url, excerpt, note, tags, site_name, capture_type, captured_at)
        VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s)
        RETURNING {CAPTURE_COLUMNS}
        """,
        (
            data.workspace_id, data.title, data.url, data.excerpt, data.note,
            data.tags, data.site_name, data.capture_type, data.captured_at,
        ),
    )
    return await cur.fetchone()


async def list_captures(
    conn: AsyncConnection, workspace_id: UUID, limit: int
) -> list[dict[str, Any]]:
    cur = await conn.execute(
        f"""
        SELECT {CAPTURE_COLUMNS} FROM captures
        WHERE workspace_id = %s
        ORDER BY created_at DESC
        LIMIT %s
        """,
        (workspace_id, limit),
    )
    return await cur.fetchall()


async def claim_unindexed_captures(
    conn: AsyncConnection,
    statuses: tuple[str, ...] = ("pending", "failed"),
    limit: int = 500,
) -> list[dict[str, Any]]:
    """Captures in `statuses`, reset to pending so they can be indexed again."""
    cur = await conn.execute(
        f"""
        UPDATE captures SET status = 'pending', status_detail = NULL
        WHERE id IN (
            SELECT id FROM captures WHERE status = ANY(%s)
            ORDER BY created_at LIMIT %s
        )
        RETURNING {CAPTURE_COLUMNS}
        """,
        (list(statuses), limit),
    )
    return await cur.fetchall()


async def get_capture(conn: AsyncConnection, capture_id: UUID) -> Optional[dict[str, Any]]:
    cur = await conn.execute(
        f"SELECT {CAPTURE_COLUMNS} FROM captures WHERE id = %s", (capture_id,)
    )
    return await cur.fetchone()


async def delete_capture(conn: AsyncConnection, capture_id: UUID) -> bool:
    # Delete the capture first: ingestion only inserts chunks while holding a
    # FOR KEY SHARE lock on this row, so after this statement no new chunks can
    # appear, and the next one removes every chunk already committed.
    async with conn.transaction():
        cur = await conn.execute("DELETE FROM captures WHERE id = %s", (capture_id,))
        await conn.execute("DELETE FROM doc_embedding WHERE doc_id = %s", (str(capture_id),))
        return cur.rowcount > 0


async def set_capture_status(
    conn: AsyncConnection, capture_id: str, status: str, detail: Optional[str]
) -> None:
    await conn.execute(
        "UPDATE captures SET status = %s, status_detail = %s WHERE id = %s",
        (status, detail, capture_id),
    )


async def search_chunks(
    conn: AsyncConnection, workspace_id: UUID, embedding: list[float], limit: int
) -> list[dict[str, Any]]:
    """Nearest chunks by cosine distance, joined to their (still existing) capture."""
    vector = Vector(embedding)
    cur = await conn.execute(
        """
        SELECT c.id AS capture_id, c.title, c.url, c.site_name,
               e.chunk_index, e.content, e.embedding <=> %s AS distance
        FROM doc_embedding e
        JOIN captures c ON c.id::text = e.doc_id
        WHERE e.workspace_id = %s
        ORDER BY e.embedding <=> %s
        LIMIT %s
        """,
        (vector, workspace_id, vector, limit),
    )
    return await cur.fetchall()

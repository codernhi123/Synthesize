-- Captures saved from the browser extension. Each capture is embedded into
-- doc_embedding with doc_id = captures.id::text.

CREATE TABLE IF NOT EXISTS captures (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    workspace_id  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
    title         TEXT NOT NULL,
    url           TEXT NOT NULL,
    site_name     TEXT,
    excerpt       TEXT NOT NULL DEFAULT '',
    note          TEXT,
    tags          TEXT[] NOT NULL DEFAULT '{}',
    capture_type  VARCHAR(20) NOT NULL DEFAULT 'selection'
                  CHECK (capture_type IN ('selection', 'page')),
    status        VARCHAR(20) NOT NULL DEFAULT 'pending'
                  CHECK (status IN ('pending', 'indexed', 'failed')),
    status_detail TEXT,
    captured_at   TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at    TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS idx_captures_workspace_created
    ON captures (workspace_id, created_at DESC);

-- No auth yet: every client writes to this workspace (DEFAULT_WORKSPACE_ID in
-- packages/shared).
INSERT INTO workspaces (id, ws_name)
VALUES ('00000000-0000-0000-0000-000000000001', 'Default workspace')
ON CONFLICT (id) DO NOTHING;

-- IVFFlat trains its lists on the rows present at build time, so an index
-- built on an empty table returns poor matches. HNSW needs no training.
DROP INDEX IF EXISTS idx_doc_embedding_embedding;
CREATE INDEX IF NOT EXISTS idx_doc_embedding_embedding_hnsw
    ON doc_embedding
    USING hnsw (embedding vector_cosine_ops);

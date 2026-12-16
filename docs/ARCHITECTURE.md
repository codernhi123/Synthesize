# Synthesize MVP Architecture

Synthesize is organized as a monorepo: a pnpm workspace for the TypeScript apps (browser extension, web dashboard, shared package) plus a Python backend. Shared contracts live in `packages/shared`; the backend mirrors them in `apps/backend/api/schemas.py`, so a change to a request shape or limit touches both in the same pull request.

## Why Monorepo

The extension captures research content, the backend stores and retrieves it, and the optional web dashboard can browse team captures. Keeping them in one repository makes it easy to change related frontend and backend code together, share TypeScript types, and run every test from one checkout.

## Components

- `apps/extension`: Plasmo, React, and TypeScript Chrome extension (MV3).
  - `background.ts`: keyboard quick capture (Ctrl/⌘+Shift+Y), 1.5 s undo window, then saves locally and syncs to the backend.
  - `popup.tsx`: quick-capture preview, revert, sync status.
  - `sidepanel/`: capture review form (title, URL, excerpt, note, tags) with validation; list of saved captures with sync status, retry and remove.
  - `tabs/chat.tsx`: research chat over the workspace with cited sources; conversations are kept in `chrome.storage.local`.
  - `utils/api.ts`: typed client for the backend; `utils/captureSync.ts`: local → backend sync.
- `apps/backend`: Python FastAPI service (`api/main.py`).
  - Stores captures in PostgreSQL (`db/migrations`).
  - Runs the ingestion pipeline (`RAG/pipeline/ingestion.py`) in-process: clean → chunk → embed (OpenAI `text-embedding-3-small`) → `doc_embedding` (pgvector, HNSW index). Each capture's `status` goes `pending` → `indexed` or `failed`.
  - `/chat` (`api/rag.py`): embeds the question, retrieves the nearest chunks in the workspace, asks the chat model to answer only from those numbered sources, and returns the answer with the sources it cited.
- `apps/web`: React dashboard placeholder.
- `packages/shared`: types, limits, `validateCaptureDraft`, citation parsing. Pure TypeScript, no dependencies.

## Data Flow

1. The user highlights text and presses the shortcut, or uses *Capture Page* in the side panel and edits the draft.
2. The extension validates the draft and `POST /captures`. Quick captures are saved locally first, so nothing is lost when the backend is down; they sync when it is back.
3. The backend validates again, stores the capture, and queues it for ingestion.
4. The ingestion pipeline chunks and embeds it, then marks the capture `indexed`.
5. In the chat page, `POST /chat` retrieves relevant chunks and returns an answer with `[n]` citations that link to the captured pages.

## Current Scope

- No authentication yet: every client uses the seeded default workspace (`DEFAULT_WORKSPACE_ID`). The `users`, `memberships` and `messages` tables exist for later.
- Conversations live in the browser, not the database.
- The backend needs `OPENAI_API_KEY` for indexing and chat; without it captures are still stored (as `pending`) and are indexed once the key is set and the backend restarts.

## Near-Term Plan

- Authentication and workspace membership, then per-user workspaces in the extension.
- Store conversations server-side so a team can share them.
- Streamed chat responses.
- Fill in the web dashboard for browsing and managing captures.

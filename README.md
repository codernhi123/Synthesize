# Synthesize

Collaborative browser extension that helps research teams collect, organize, and query web knowledge together.

Highlight text on any page, press **Ctrl+Shift+Y** (⌘+Shift+Y on Mac), and it is saved to your team workspace. Then ask questions in the chat page and get answers that cite the pages you captured.

## Project Structure

- `apps/extension`: Plasmo, React, and TypeScript Chrome extension: quick capture, side panel capture form, and the research chat page.
- `apps/backend`: Python FastAPI backend with PostgreSQL + pgvector. Stores captures, embeds them (RAG ingestion pipeline), and answers questions with citations.
- `apps/web`: React and TypeScript dashboard placeholder for a future web workspace.
- `packages/shared`: Shared TypeScript types, limits, and validation used by the extension (mirrored in `apps/backend/api/schemas.py`).
- `docs`: Architecture and MVP planning notes.

## Prerequisites

- Node 22 and pnpm 9.15 (`npm install -g pnpm@9.15.0`)
- Docker, for PostgreSQL and the backend
- An OpenAI API key (embeddings + chat). For offline development, see [Without an OpenAI key](#without-an-openai-key).
- Chrome or another Chromium-based browser (version 127+)

## Setup

```bash
pnpm install
```

```bash
cp .env.example .env
```

Fill in `POSTGRES_PASSWORD` and `OPENAI_API_KEY` in `.env`.

## Run The Backend

Starts PostgreSQL (with migrations), the backend on `http://localhost:8000`, and the web placeholder:

```bash
docker compose up --build
```

Health check: `http://localhost:8000/health`

Migrations in `apps/backend/db/migrations` only run when the database volume is first created. After pulling new migrations, either apply them by hand or reset the volume (this deletes local data):

```bash
docker compose down -v
```

### Run the backend without Docker

With PostgreSQL + pgvector already running and migrated, from the repo root:

```bash
pip install -r apps/backend/requirements.txt
```

```bash
pnpm dev:backend
```

It reads `DB_HOST`, `DB_PORT`, `DB_NAME`, `DB_USER`, `DB_PASSWORD` (falling back to `POSTGRES_*`) and `OPENAI_API_KEY` from the environment.

### Without an OpenAI key

A deterministic fake of the two OpenAI endpoints lets the whole stack run offline:

```bash
python -m apps.backend.tests.fake_openai --port 8787
```

Then start the backend with `OPENAI_API_KEY=fake` and `OPENAI_BASE_URL=http://127.0.0.1:8787/v1`.

## Run The Extension

```bash
pnpm dev:extension
```

1. Open `chrome://extensions`.
2. Turn on Developer mode.
3. Click Load unpacked.
4. Select `apps/extension/build/chrome-mv3-dev`.

The extension talks to `http://localhost:8000` by default. To change it, copy `apps/extension/.env.example` to `apps/extension/.env` and set `PLASMO_PUBLIC_API_URL`.

### Using it

- **Quick capture:** highlight text, press Ctrl/⌘+Shift+Y. A popup shows the capture with a 1.5 second undo, then it is saved and synced to the workspace. If the backend is down it is kept locally and synced later.
- **Side panel:** open it from the popup. *Capture Page* grabs your selection (or the whole page), lets you edit the title, URL, excerpt, note and tags, validates them, and saves to the workspace. Saved captures show their sync status, with retry and remove.
- **Chat:** click *Ask* in the popup or side panel. Questions are answered only from workspace captures, with numbered citations that link to the source pages. Conversations are stored in the browser.

## API

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/health` | Service and database status |
| POST | `/captures` | Create a capture (validated; queued for embedding) |
| GET | `/captures?workspaceId=&limit=` | List captures, newest first |
| GET | `/captures/{id}` | One capture, including indexing `status` |
| DELETE | `/captures/{id}` | Delete a capture and its embeddings |
| POST | `/chat` | Answer a question from the workspace, with `[n]` citations |

Errors are `{"error": {"code", "message", "fields"?}}`. Request and response shapes are in `packages/shared/src/index.ts`. Until auth exists, everything uses the seeded default workspace `00000000-0000-0000-0000-000000000001`.

## Tests

Shared validation:

```bash
pnpm --filter @synthesize/shared test
```

Backend unit and integration tests. The integration tests need PostgreSQL with pgvector; they create and drop a `synthesize_test` database and are skipped if no server is reachable:

```bash
TEST_DB_HOST=localhost TEST_DB_USER=postgres TEST_DB_PASSWORD=... pnpm test:backend
```

Extension end-to-end tests (Playwright, builds first):

```bash
pnpm --filter @synthesize/extension test:e2e
```

`full-stack.spec.ts` drives capture → sync → chat against a live backend. Run the backend (with the fake OpenAI server for stable answers) on `http://localhost:8000`, then:

```bash
SYNTHESIZE_E2E_BACKEND=http://localhost:8000 pnpm --filter @synthesize/extension test:e2e
```

Set `CHROMIUM_PATH` if Playwright's bundled Chromium is not installed.

## Useful Commands

```bash
pnpm typecheck
pnpm build
pnpm dev:web
```

<p align="center">
  <img src="docs/images/logo.svg" width="52" height="52" alt="">
</p>

<h1 align="center">Synthesize</h1>

<p align="center">
  A research workspace in your browser.<br>
  Capture what matters on any page, then ask questions across everything your team saved
  and get answers that cite their sources.
</p>

<br>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/images/chat-dark.png">
  <img src="docs/images/chat-light.png" alt="The Synthesize chat page: an answer with numbered citations next to the list of cited sources">
</picture>

## How it works

1. **Capture.** Highlight text and press <kbd>Ctrl</kbd> <kbd>Shift</kbd> <kbd>Y</kbd> (<kbd>⌘</kbd> <kbd>Shift</kbd> <kbd>Y</kbd> on Mac). You get 1.5 seconds to undo, then it is saved. For more control, open the side panel to edit the title, excerpt, note and tags before saving.
2. **Index.** The backend stores each capture, splits it into chunks and embeds them in PostgreSQL with pgvector.
3. **Ask.** The chat page answers only from your workspace and numbers every claim, so you can open the page it came from.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/sidepanel-dark.png">
    <img src="docs/images/sidepanel-light.png" width="300" align="top" alt="The side panel reviewing a capture before it is saved">
  </picture>
  &nbsp;&nbsp;
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/images/popup-dark.png">
    <img src="docs/images/popup-light.png" width="300" align="top" alt="The quick capture popup after a capture was saved and synced">
  </picture>
</p>

## Quick start

You need Docker, Node 22.18 or newer with pnpm 9.15, Chrome 127 or newer, and an OpenAI API key.

**1. Configure.** Copy the example environment file, then set `POSTGRES_PASSWORD` and `OPENAI_API_KEY` in `.env`.

```bash
cp .env.example .env
```

**2. Start the backend.** This runs PostgreSQL (applying the migrations) and the API on `http://localhost:8000`.

```bash
docker compose up --build
```

**3. Load the extension.**

```bash
pnpm install
```

```bash
pnpm dev:extension
```

Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and select `apps/extension/build/chrome-mv3-dev`.

Highlight something on a page and press the shortcut. Open the side panel from the popup, or click **Ask** to open the chat.

## Development

### Project layout

| Path | What it is |
| --- | --- |
| `apps/extension` | Chrome extension (Plasmo, React, Tailwind): quick capture, side panel, chat page |
| `apps/backend` | FastAPI service: captures, ingestion pipeline, retrieval and cited answers |
| `apps/web` | Placeholder for a web dashboard |
| `packages/shared` | Types, limits and validation shared by the extension and mirrored by the backend |
| `docs` | [Architecture](docs/ARCHITECTURE.md) and [MVP tasks](docs/MVP_TASKS.md) |

### Configuration

| Variable | Used by | Default |
| --- | --- | --- |
| `OPENAI_API_KEY` | backend | required for indexing and chat |
| `OPENAI_CHAT_MODEL` | backend | `gpt-5-mini` |
| `OPENAI_EMBEDDING_MODEL` | backend | `text-embedding-3-small` (must return 1536 dimensions) |
| `OPENAI_BASE_URL` | backend | `https://api.openai.com/v1` |
| `DB_HOST` `DB_PORT` `DB_NAME` `DB_USER` `DB_PASSWORD` | backend | falls back to `POSTGRES_*` |
| `PLASMO_PUBLIC_API_URL` | extension, in `apps/extension/.env` | `http://localhost:8000` |

### Running the backend without Docker

With PostgreSQL and pgvector running (for example `docker compose up db`) and the migrations in `apps/backend/db/migrations` applied:

```bash
pip install -r apps/backend/requirements.txt
```

```bash
pnpm dev:backend
```

It reads settings from the root `.env`, so set `DB_HOST=localhost` there.

Migrations run automatically only when the Docker database volume is first created. After pulling a new migration, apply it by hand or reset the volume, which deletes local data:

```bash
docker compose down -v
```

### Working without an OpenAI key

A deterministic stand-in for the OpenAI endpoints lets the whole stack run offline:

```bash
python -m apps.backend.tests.fake_openai --port 8787
```

Then set `OPENAI_API_KEY=fake` and `OPENAI_BASE_URL=http://127.0.0.1:8787/v1` in `.env` and run `pnpm dev:backend`. Under Docker, use `http://host.docker.internal:8787/v1` instead, and start the fake server with `--host 0.0.0.0`.

### API

| Method | Path | |
| --- | --- | --- |
| `GET` | `/health` | Service and database status |
| `POST` | `/captures` | Validate and store a capture, then queue it for indexing |
| `GET` | `/captures` | List captures, newest first (`workspaceId`, `limit`) |
| `GET` | `/captures/{id}` | One capture, with its indexing `status` |
| `DELETE` | `/captures/{id}` | Delete a capture and its embeddings |
| `POST` | `/chat` | Answer a question from the workspace, citing sources as `[n]` |

Errors look like `{"error": {"code", "message", "fields"}}`. Shapes are defined in [`packages/shared/src/index.ts`](packages/shared/src/index.ts). Until there is authentication, everything uses the seeded default workspace.

### Tests

```bash
pnpm --filter @synthesize/shared test
```

The backend tests need PostgreSQL with pgvector. They create and drop a `synthesize_test` database, and are skipped when no server is reachable.

```bash
TEST_DB_HOST=localhost TEST_DB_USER=postgres TEST_DB_PASSWORD=postgres pnpm test:backend
```

The extension's Playwright tests build it first. The full-stack test also needs the backend running on `http://localhost:8000`. Point that backend at a throwaway database and the fake OpenAI server: the test only creates and deletes captures on its own test domain, but its answers assume no other captures exist.

```bash
SYNTHESIZE_E2E_BACKEND=http://localhost:8000 pnpm --filter @synthesize/extension test:e2e
```

Set `CHROMIUM_PATH` if Playwright's own Chromium is not installed. To refresh the screenshots in this README:

```bash
UPDATE_README_SCREENSHOTS=1 pnpm --filter @synthesize/extension test:e2e readme
```

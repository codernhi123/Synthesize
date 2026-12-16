# MVP Tasks

## Foundation

- [x] Install dependencies with `pnpm install`.
- [x] Confirm `pnpm typecheck` works across the workspace.
- [x] First browser target: Chrome / Chromium (MV3, version 127+).
- [ ] Add formatting and linting.

## Extension Capture Flow

- [x] Read selected text from the active tab (quick capture and side panel).
- [x] Capture page metadata: URL, title, site name, and timestamp.
- [x] Side panel form to review and edit the title, excerpt, note, and tags.
- [x] Validate before sending: title, valid http(s) URL, duplicate tags, text length.
- [x] Send captures to the backend and show success, field errors, or offline state.
- [x] Sync quick captures in the background, with retry.

## Backend

- [x] Request and response types for captures and chat (`packages/shared`, `api/schemas.py`).
- [x] Create, list, get, and delete capture endpoints with validation.
- [x] Structured success and error responses the extension displays.
- [x] Database persistence (`captures` table) and embedding into pgvector.
- [x] Retrieval and chat answers with citations.

## Shared Package

- [x] Capture, chat, and error contracts.
- [x] Pure validation and citation-parsing utilities with tests.

## Later, Not Yet

- Authentication and team membership.
- Server-side, shareable conversations.
- Streaming answers.
- Full workspace dashboard pages for browsing, searching, and managing saved captures.

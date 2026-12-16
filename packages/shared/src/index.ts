// Shared contracts between the extension, the web dashboard and the backend.
// The Python backend (apps/backend/app/schemas.py) mirrors these shapes and
// limits, so change both together.

export type WorkspaceId = string
export type CaptureId = string

/** Seeded by apps/backend/db/migrations/003_captures.sql until auth exists. */
export const DEFAULT_WORKSPACE_ID: WorkspaceId =
  "00000000-0000-0000-0000-000000000001"

export const CAPTURE_LIMITS = {
  titleMax: 300,
  urlMax: 2048,
  excerptMax: 50_000,
  noteMax: 5_000,
  tagsMax: 20,
  tagMax: 40,
  /** Read from page metadata, so it is trimmed to fit rather than rejected. */
  siteNameMax: 300
} as const

// ── Captures ────────────────────────────────

export type CaptureType = "selection" | "page"

/** pending: stored, not yet searchable. indexed: embedded. failed: embedding failed. */
export type CaptureStatus = "pending" | "indexed" | "failed"

/** What the user reviews before saving a capture. */
export type CaptureDraft = {
  title: string
  url: string
  excerpt: string
  note?: string
  tags?: string[]
  siteName?: string
  captureType: CaptureType
  capturedAt: string
}

export type CreateCaptureRequest = CaptureDraft & {
  workspaceId: WorkspaceId
}

export type CaptureRecord = {
  id: CaptureId
  workspaceId: WorkspaceId
  title: string
  url: string
  excerpt: string
  note: string | null
  tags: string[]
  siteName: string | null
  captureType: CaptureType
  capturedAt: string
  createdAt: string
  status: CaptureStatus
}

export type CreateCaptureResponse = { capture: CaptureRecord }
export type ListCapturesResponse = { captures: CaptureRecord[] }

// ── Chat ────────────────────────────────────

export type ChatRole = "user" | "assistant"

export type ChatTurn = {
  role: ChatRole
  content: string
}

export type ChatRequest = {
  workspaceId: WorkspaceId
  question: string
  /** Earlier turns of the same conversation, oldest first. */
  history?: ChatTurn[]
}

/** A capture cited in an answer. `index` matches the [n] markers in the answer text. */
export type ChatSource = {
  index: number
  captureId: CaptureId
  title: string
  url: string
  siteName: string | null
  snippet: string
}

export type ChatResponse = {
  answer: string
  sources: ChatSource[]
}

export const CHAT_LIMITS = {
  questionMax: 4_000,
  historyMax: 12
} as const

// ── Errors / health ─────────────────────────

export type ApiErrorResponse = {
  error: {
    code: string
    message: string
    /** Field name → message, for validation errors. */
    fields?: Record<string, string>
  }
}

export type ApiHealthResponse = {
  ok: boolean
  service: "synthesize-backend"
  database: boolean
}

// ── Utilities ───────────────────────────────

export function normalizeTags(tags: string[] = []): string[] {
  return Array.from(
    new Set(tags.map((tag) => tag.trim().toLowerCase()).filter(Boolean))
  )
}

/** "AI, research ,ai" → ["AI", "research", "ai"] (no dedupe; validation flags duplicates). */
export function parseTagInput(input: string): string[] {
  return input
    .split(",")
    .map((tag) => tag.trim())
    .filter(Boolean)
}

/** Cuts text to at most `max` UTF-16 units without splitting a surrogate pair. */
export function truncateText(text: string, max: number): string {
  if (text.length <= max) {
    return text
  }
  const cut = text.slice(0, max)
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut
}

/** Shortens an over-long URL by dropping its fragment, then its query string. */
export function clampUrl(url: string, max: number = CAPTURE_LIMITS.urlMax): string {
  if (url.length <= max) {
    return url
  }
  try {
    const parsed = new URL(url)
    parsed.hash = ""
    if (parsed.href.length <= max) return parsed.href
    parsed.search = ""
    if (parsed.href.length <= max) return parsed.href
    return parsed.href.slice(0, max)
  } catch {
    return url
  }
}

/** Length in Unicode code points, which is how the Python backend counts. */
export function codePointLength(text: string): number {
  return Array.from(text).length
}

export function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

export type CaptureDraftField = "title" | "url" | "excerpt" | "note" | "tags"

export type CaptureValidationResult =
  | { ok: true; value: CaptureDraft }
  | { ok: false; errors: Partial<Record<CaptureDraftField, string>> }

/** Validates a draft and returns a trimmed, tag-normalized copy. */
export function validateCaptureDraft(draft: CaptureDraft): CaptureValidationResult {
  const errors: Partial<Record<CaptureDraftField, string>> = {}
  const title = draft.title.trim()
  const url = draft.url.trim()
  const excerpt = draft.excerpt.trim()
  const note = draft.note?.trim() ?? ""
  const rawTags = (draft.tags ?? []).map((tag) => tag.trim()).filter(Boolean)

  if (!title) {
    errors.title = "Add a title."
  } else if (title.length > CAPTURE_LIMITS.titleMax) {
    errors.title = `Keep the title under ${CAPTURE_LIMITS.titleMax} characters.`
  }

  if (!isHttpUrl(url)) {
    errors.url = "Use a valid http(s) URL."
  } else if (url.length > CAPTURE_LIMITS.urlMax) {
    errors.url = `URLs are limited to ${CAPTURE_LIMITS.urlMax} characters.`
  }

  if (!excerpt && !note) {
    errors.excerpt = "Add captured text or a note."
  } else if (excerpt.length > CAPTURE_LIMITS.excerptMax) {
    errors.excerpt = `Captured text is limited to ${CAPTURE_LIMITS.excerptMax.toLocaleString("en-US")} characters.`
  }

  if (note.length > CAPTURE_LIMITS.noteMax) {
    errors.note = `Keep the note under ${CAPTURE_LIMITS.noteMax.toLocaleString("en-US")} characters.`
  }

  const seen = new Set<string>()
  for (const tag of rawTags) {
    const key = tag.toLowerCase()
    if (tag.length > CAPTURE_LIMITS.tagMax) {
      errors.tags = `Tags are limited to ${CAPTURE_LIMITS.tagMax} characters.`
      break
    }
    if (seen.has(key)) {
      errors.tags = `Duplicate tag: "${key}".`
      break
    }
    seen.add(key)
  }
  if (!errors.tags && rawTags.length > CAPTURE_LIMITS.tagsMax) {
    errors.tags = `Use at most ${CAPTURE_LIMITS.tagsMax} tags.`
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      ...draft,
      title,
      url,
      excerpt,
      note: note || undefined,
      tags: normalizeTags(rawTags),
      siteName:
        truncateText(draft.siteName?.trim() ?? "", CAPTURE_LIMITS.siteNameMax).trim() ||
        undefined
    }
  }
}

/** Splits answer text into plain text and [n] citation markers. */
export type AnswerSegment =
  | { type: "text"; text: string }
  | { type: "citation"; index: number }

export function splitCitations(answer: string): AnswerSegment[] {
  const segments: AnswerSegment[] = []
  const pattern = /\[(\d{1,3})\]/g
  let cursor = 0

  for (const match of answer.matchAll(pattern)) {
    const start = match.index ?? 0
    if (start > cursor) {
      segments.push({ type: "text", text: answer.slice(cursor, start) })
    }
    segments.push({ type: "citation", index: Number(match[1]) })
    cursor = start + match[0].length
  }

  if (cursor < answer.length) {
    segments.push({ type: "text", text: answer.slice(cursor) })
  }

  return segments
}

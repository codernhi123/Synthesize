import {
  CAPTURE_LIMITS,
  parseTagInput,
  validateCaptureDraft,
  type CaptureDraftField,
  type CaptureType
} from "@synthesize/shared"
import {
  AlertCircle,
  CheckCircle2,
  FileText,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Trash2
} from "lucide-react"
import { useCallback, useEffect, useId, useState, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

import {
  ApiRequestError,
  checkHealth,
  createCapture,
  deleteCapture,
  errorMessage
} from "../utils/api"
import { captureActiveTab } from "../utils/captureActiveTab"
import {
  addSavedCapture,
  CAPTURE_STORAGE_KEYS,
  readCaptureStorage,
  removeSavedCapture,
  type SavedCapture
} from "../utils/captureStorage"
import {
  hostnameOf,
  syncCapturesWithStatus,
  syncSavedCapture
} from "../utils/captureSync"
import { openChatPage } from "../utils/config"

import "../style.css"

type DraftForm = {
  title: string
  url: string
  excerpt: string
  note: string
  tagsInput: string
  siteName: string
  captureType: CaptureType
  capturedAt: string
  trimmedFrom: number | null
}

type FieldErrors = Partial<Record<CaptureDraftField, string>>

const inputClass =
  "w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-sm outline-none transition-colors placeholder:text-muted-foreground focus:border-primary focus:ring-2 focus:ring-primary/15 aria-[invalid=true]:border-destructive"

function Field({
  label,
  hint,
  error,
  children
}: {
  label: string
  hint?: ReactNode
  error?: string
  children: (props: { id: string; invalid: boolean; describedBy?: string }) => ReactNode
}) {
  const id = useId()
  const messageId = `${id}-message`
  const message = error ?? hint

  return (
    <div className="grid gap-1.5">
      <label className="text-xs font-semibold text-foreground" htmlFor={id}>
        {label}
      </label>
      {children({ id, invalid: Boolean(error), describedBy: message ? messageId : undefined })}
      {message ? (
        <p
          id={messageId}
          className={cn(
            "m-0 text-[11px] leading-4",
            error ? "text-destructive" : "text-muted-foreground"
          )}>
          {message}
        </p>
      ) : null}
    </div>
  )
}

function SyncBadge({
  capture,
  onRetry
}: {
  capture: SavedCapture
  onRetry: () => void
}) {
  if (capture.syncStatus === "synced") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-primary">
        <CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" />
        In workspace
      </span>
    )
  }

  if (capture.syncStatus === "syncing") {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground">
        <Loader2 aria-hidden="true" className="h-3.5 w-3.5 animate-spin" />
        Syncing…
      </span>
    )
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-destructive">
      <AlertCircle aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate" title={capture.syncError}>
        Not synced{capture.syncError ? `: ${capture.syncError}` : ""}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex shrink-0 items-center gap-1 rounded px-1 font-semibold text-primary hover:underline">
        <RefreshCw aria-hidden="true" className="h-3 w-3" />
        Retry
      </button>
    </span>
  )
}

export function SidePanel() {
  const [draft, setDraft] = useState<DraftForm | null>(null)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})
  const [formError, setFormError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [isCapturing, setIsCapturing] = useState(false)
  const [isSaving, setIsSaving] = useState(false)
  const [savedCaptures, setSavedCaptures] = useState<SavedCapture[]>([])
  const [backendOnline, setBackendOnline] = useState<boolean | null>(null)

  const refreshBackend = useCallback(async () => {
    const online = await checkHealth()
    setBackendOnline(online)

    if (online) {
      // Captures saved while the backend was down go up now.
      await syncCapturesWithStatus(["failed"])
    }
  }, [])

  useEffect(() => {
    void readCaptureStorage().then((state) => {
      setSavedCaptures(state.savedCaptures)
    })
    void refreshBackend()

    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      const savedCaptureChange = changes[CAPTURE_STORAGE_KEYS.savedCaptures]

      if (areaName === "local" && savedCaptureChange) {
        setSavedCaptures((savedCaptureChange.newValue as SavedCapture[]) ?? [])
      }
    }

    chrome.storage.onChanged.addListener(handleStorageChange)
    return () => chrome.storage.onChanged.removeListener(handleStorageChange)
  }, [refreshBackend])

  function updateDraft(patch: Partial<DraftForm>) {
    setDraft((current) => (current ? { ...current, ...patch } : current))
    setFieldErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch)) {
        delete next[(key === "tagsInput" ? "tags" : key) as CaptureDraftField]
      }
      return next
    })
  }

  async function handleCapturePage() {
    setIsCapturing(true)
    setFormError(null)
    setNotice(null)
    setFieldErrors({})

    try {
      const captured = await captureActiveTab()
      const text = captured.text.trim()

      setDraft({
        title: captured.title || hostnameOf(captured.url),
        url: captured.url,
        excerpt: text.slice(0, CAPTURE_LIMITS.excerptMax),
        note: "",
        tagsInput: "",
        siteName: captured.siteName,
        captureType: captured.captureType,
        capturedAt: captured.capturedAt,
        trimmedFrom: text.length > CAPTURE_LIMITS.excerptMax ? text.length : null
      })
    } catch (captureError) {
      setDraft(null)
      setFormError(errorMessage(captureError, "Capture failed for the active page."))
    } finally {
      setIsCapturing(false)
    }
  }

  async function handleSave(event: React.FormEvent) {
    event.preventDefault()

    if (!draft) {
      return
    }

    const validation = validateCaptureDraft({
      title: draft.title,
      url: draft.url,
      excerpt: draft.excerpt,
      note: draft.note,
      tags: parseTagInput(draft.tagsInput),
      siteName: draft.siteName,
      captureType: draft.captureType,
      capturedAt: draft.capturedAt
    })

    if (validation.ok === false) {
      setFieldErrors(validation.errors)
      setFormError("Fix the highlighted fields, then save again.")
      return
    }

    const value = validation.value
    const localCapture: SavedCapture = {
      id: crypto.randomUUID(),
      title: value.title,
      url: value.url,
      text: value.excerpt,
      characterCount: value.excerpt.length,
      capturedAt: value.capturedAt,
      siteName: value.siteName,
      captureType: value.captureType,
      note: value.note,
      tags: value.tags,
      savedAt: new Date().toISOString()
    }

    setIsSaving(true)
    setFormError(null)

    try {
      const record = await createCapture(value)
      await addSavedCapture({ ...localCapture, syncStatus: "synced", remoteId: record.id })
      setDraft(null)
      setFieldErrors({})
      setNotice("Saved to your workspace.")
      setBackendOnline(true)
    } catch (saveError) {
      if (saveError instanceof ApiRequestError && saveError.code === "network_error") {
        await addSavedCapture({
          ...localCapture,
          syncStatus: "failed",
          syncError: saveError.message
        })
        setDraft(null)
        setBackendOnline(false)
        setNotice("The backend is offline, so this was saved locally. It syncs when the backend is back.")
        return
      }

      if (saveError instanceof ApiRequestError && Object.keys(saveError.fields).length) {
        setFieldErrors(saveError.fields as FieldErrors)
      }
      setFormError(errorMessage(saveError, "The capture could not be saved."))
    } finally {
      setIsSaving(false)
    }
  }

  async function handleRemove(capture: SavedCapture) {
    setNotice(null)
    setFormError(null)

    try {
      if (capture.remoteId) {
        await deleteCapture(capture.remoteId)
      }
      await removeSavedCapture(capture.id)
    } catch (removeError) {
      setFormError(errorMessage(removeError, "The capture could not be removed."))
    }
  }

  return (
    <main className="grid min-h-screen content-start gap-5 bg-background p-5 text-foreground">
      <header className="flex items-start justify-between gap-3">
        <div>
          <p className="m-0 text-[11px] font-bold uppercase tracking-[0.14em] text-primary">
            Synthesize
          </p>
          <h1 className="m-0 mt-1 text-xl font-semibold leading-tight">
            Capture research
          </h1>
          <p
            className={cn(
              "m-0 mt-1.5 inline-flex items-center gap-1.5 text-[11px]",
              backendOnline === false ? "text-destructive" : "text-muted-foreground"
            )}>
            <span
              aria-hidden="true"
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                backendOnline === null && "bg-muted-foreground",
                backendOnline === true && "bg-emerald-500",
                backendOnline === false && "bg-destructive"
              )}
            />
            {backendOnline === null
              ? "Checking backend…"
              : backendOnline
                ? "Backend connected"
                : "Backend offline"}
          </p>
        </div>
        <Button
          className="gap-1.5"
          size="sm"
          variant="outline"
          type="button"
          onClick={() => void openChatPage()}>
          <MessageSquareText aria-hidden="true" className="h-4 w-4" />
          Ask
        </Button>
      </header>

      <section aria-label="Capture actions" className="grid gap-2">
        <Button
          className="w-full gap-2"
          type="button"
          onClick={handleCapturePage}
          disabled={isCapturing || isSaving}>
          {isCapturing ? (
            <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
          ) : (
            <FileText aria-hidden="true" className="h-4 w-4" />
          )}
          {isCapturing ? "Capturing…" : "Capture Page"}
        </Button>
        <p className="m-0 text-center text-[11px] text-muted-foreground">
          Captures your highlighted text, or the whole page if nothing is selected.
        </p>
      </section>

      {notice ? (
        <p
          role="status"
          className="m-0 rounded-md bg-secondary px-3 py-2.5 text-[13px] leading-5 text-secondary-foreground">
          {notice}
        </p>
      ) : null}

      {formError && !draft ? (
        <p role="alert" className="m-0 rounded-md bg-destructive/10 px-3 py-2.5 text-[13px] leading-5 text-destructive">
          {formError}
        </p>
      ) : null}

      {draft ? (
        <form
          aria-label="Review capture"
          className="grid gap-4 rounded-lg border bg-card p-4 shadow-sm"
          noValidate
          onSubmit={handleSave}>
          <div className="flex items-center justify-between gap-2">
            <h2 className="m-0 text-sm font-semibold">Review capture</h2>
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-secondary-foreground">
              {draft.captureType === "selection" ? "Selection" : "Full page"}
            </span>
          </div>

          <Field label="Title" error={fieldErrors.title}>
            {({ id, invalid, describedBy }) => (
              <input
                id={id}
                className={inputClass}
                value={draft.title}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ title: event.target.value })}
              />
            )}
          </Field>

          <Field label="URL" error={fieldErrors.url}>
            {({ id, invalid, describedBy }) => (
              <input
                id={id}
                className={inputClass}
                value={draft.url}
                inputMode="url"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ url: event.target.value })}
              />
            )}
          </Field>

          <Field
            label="Excerpt"
            error={fieldErrors.excerpt}
            hint={
              draft.trimmedFrom
                ? `Page text was trimmed from ${draft.trimmedFrom.toLocaleString()} to ${CAPTURE_LIMITS.excerptMax.toLocaleString()} characters.`
                : `${draft.excerpt.length.toLocaleString()} / ${CAPTURE_LIMITS.excerptMax.toLocaleString()} characters`
            }>
            {({ id, invalid, describedBy }) => (
              <textarea
                id={id}
                className={cn(inputClass, "min-h-[140px] resize-y leading-5")}
                value={draft.excerpt}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ excerpt: event.target.value })}
              />
            )}
          </Field>

          <Field label="Note" error={fieldErrors.note} hint="Why this matters, in your words.">
            {({ id, invalid, describedBy }) => (
              <textarea
                id={id}
                className={cn(inputClass, "min-h-[64px] resize-y leading-5")}
                value={draft.note}
                placeholder="Optional"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ note: event.target.value })}
              />
            )}
          </Field>

          <Field label="Tags" error={fieldErrors.tags} hint="Comma-separated, e.g. pricing, competitors">
            {({ id, invalid, describedBy }) => (
              <input
                id={id}
                className={inputClass}
                value={draft.tagsInput}
                placeholder="Optional"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ tagsInput: event.target.value })}
              />
            )}
          </Field>

          {formError ? (
            <p role="alert" className="m-0 rounded-md bg-destructive/10 px-3 py-2 text-xs leading-5 text-destructive">
              {formError}
            </p>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isSaving}
              onClick={() => {
                setDraft(null)
                setFieldErrors({})
                setFormError(null)
              }}>
              Discard
            </Button>
            <Button type="submit" className="gap-2" disabled={isSaving}>
              {isSaving ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : null}
              {isSaving ? "Saving…" : "Save to workspace"}
            </Button>
          </div>
        </form>
      ) : null}

      <section aria-labelledby="saved-heading" className="grid gap-3">
        <div className="flex items-center justify-between gap-3">
          <h2 id="saved-heading" className="m-0 text-sm font-semibold">
            Saved captures
          </h2>
          <span className="min-w-6 rounded-full bg-secondary px-2 py-0.5 text-center text-xs font-bold text-secondary-foreground">
            {savedCaptures.length}
          </span>
        </div>

        {savedCaptures.length > 0 ? (
          <ol className="m-0 grid list-none gap-2.5 p-0">
            {savedCaptures.map((capture) => (
              <li key={capture.id} className="min-w-0 rounded-lg border bg-card p-3 shadow-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <a
                    className="min-w-0 truncate text-[13px] font-semibold text-primary no-underline hover:underline"
                    href={capture.url}
                    target="_blank"
                    rel="noreferrer">
                    {capture.title || "Untitled page"}
                  </a>
                  <time
                    className="shrink-0 text-[11px] text-muted-foreground"
                    dateTime={capture.savedAt}>
                    {new Date(capture.savedAt).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit"
                    })}
                  </time>
                </div>
                <p className="m-0 mt-2 line-clamp-4 whitespace-pre-wrap text-[13px] leading-5 text-foreground/85">
                  {capture.text}
                </p>
                {capture.note ? (
                  <p className="m-0 mt-2 border-l-2 border-primary/30 pl-2 text-xs italic leading-5 text-muted-foreground">
                    {capture.note}
                  </p>
                ) : null}
                {capture.tags?.length ? (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {capture.tags.map((tag) => (
                      <span
                        key={tag}
                        className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-secondary-foreground">
                        {tag}
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="mt-2.5 flex items-center justify-between gap-2 border-t pt-2">
                  <SyncBadge
                    capture={capture}
                    onRetry={() => {
                      void syncSavedCapture(capture.id).then((result) => {
                        if (result?.syncStatus === "synced") setBackendOnline(true)
                      })
                    }}
                  />
                  <button
                    type="button"
                    aria-label={`Remove ${capture.title || "capture"}`}
                    className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
                    onClick={() => void handleRemove(capture)}>
                    <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="m-0 rounded-lg border border-dashed p-4 text-center text-[13px] leading-5 text-muted-foreground">
            Highlight text on a webpage and press Cmd/Ctrl + Shift + Y.
          </p>
        )}
      </section>
    </main>
  )
}

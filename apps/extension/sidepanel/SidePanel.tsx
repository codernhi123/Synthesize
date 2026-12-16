import {
  CAPTURE_LIMITS,
  clampUrl,
  parseTagInput,
  truncateText,
  validateCaptureDraft,
  type CaptureDraftField,
  type CaptureType
} from "@synthesize/shared"
import { FileText, Loader2, MessageSquareText, RefreshCw, Trash2 } from "lucide-react"
import { useCallback, useEffect, useId, useState, type ReactNode } from "react"

import { Wordmark } from "@/components/brand"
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
  "w-full rounded-md border border-input bg-card px-3 py-2 text-[13px] text-foreground outline-none transition-shadow placeholder:text-muted-foreground focus:border-ring/50 focus:ring-2 focus:ring-ring/10 aria-[invalid=true]:border-destructive/60 aria-[invalid=true]:ring-destructive/10"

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
      <label className="text-xs font-medium text-foreground" htmlFor={id}>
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
      <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
        In workspace
      </span>
    )
  }

  if (capture.syncStatus === "syncing") {
    return (
      <span className="inline-flex items-center gap-1.5 text-[11px] text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-3 animate-spin" />
        Syncing
      </span>
    )
  }

  return (
    <span className="flex min-w-0 items-center gap-1.5 text-[11px] text-destructive">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-destructive" />
      <span className="truncate" title={capture.syncError}>
        Not synced{capture.syncError ? `: ${capture.syncError}` : ""}
      </span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex shrink-0 items-center gap-1 font-medium text-primary hover:underline">
        <RefreshCw aria-hidden="true" className="size-3" />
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
      // Captures saved while the backend was down go up now, and so do syncs
      // a closed panel or suspended worker left unfinished (a per-capture lock
      // stops two contexts from sending the same one).
      await syncCapturesWithStatus(["failed", "syncing"])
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
        title: truncateText(captured.title || hostnameOf(captured.url), CAPTURE_LIMITS.titleMax),
        url: clampUrl(captured.url),
        excerpt: truncateText(text, CAPTURE_LIMITS.excerptMax),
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
      // Delete remotely first so a failure leaves the local copy (and Retry) in place.
      const { savedCaptures: latest } = await readCaptureStorage()
      const remoteId = latest.find((item) => item.id === capture.id)?.remoteId
      if (remoteId) {
        await deleteCapture(remoteId)
      }
      const removed = await removeSavedCapture(capture.id)
      // A sync that finished in between: delete what it created. A sync still in
      // flight deletes its own result once it sees the capture is gone.
      if (removed?.remoteId && removed.remoteId !== remoteId) {
        await deleteCapture(removed.remoteId)
      }
    } catch (removeError) {
      setFormError(errorMessage(removeError, "The capture could not be removed."))
    }
  }

  return (
    <main className="grid min-h-screen content-start gap-5 bg-background px-4 py-4 text-foreground">
      <header className="grid gap-2">
        <div className="flex items-center justify-between gap-3">
          <h1 className="m-0">
            <Wordmark />
          </h1>
          <Button size="sm" variant="ghost" type="button" onClick={() => void openChatPage()}>
            <MessageSquareText aria-hidden="true" className="size-4" />
            Ask
          </Button>
        </div>
        <p
          className={cn(
            "m-0 flex items-center gap-1.5 text-[11px]",
            backendOnline === false ? "text-destructive" : "text-muted-foreground"
          )}>
          <span
            aria-hidden="true"
            className={cn(
              "size-1.5 rounded-full",
              backendOnline === null && "bg-muted-foreground/40",
              backendOnline === true && "bg-success",
              backendOnline === false && "bg-destructive"
            )}
          />
          {backendOnline === null
            ? "Checking backend…"
            : backendOnline
              ? "Backend connected"
              : "Backend offline"}
        </p>
      </header>

      <section aria-label="Capture actions" className="grid gap-1.5">
        <Button
          className="w-full"
          type="button"
          onClick={handleCapturePage}
          disabled={isCapturing || isSaving}>
          {isCapturing ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <FileText aria-hidden="true" className="size-4" />
          )}
          {isCapturing ? "Capturing…" : "Capture page"}
        </Button>
        <p className="m-0 text-[11px] leading-4 text-muted-foreground">
          Takes your highlighted text, or the whole page if nothing is selected.
        </p>
      </section>

      {notice ? (
        <p role="status" className="m-0 rounded-md bg-accent px-3 py-2 text-[13px] leading-5 text-accent-foreground">
          {notice}
        </p>
      ) : null}

      {formError && !draft ? (
        <p role="alert" className="m-0 rounded-md bg-destructive/10 px-3 py-2 text-[13px] leading-5 text-destructive">
          {formError}
        </p>
      ) : null}

      {draft ? (
        <form
          aria-label="Review capture"
          className="grid gap-3.5 rounded-lg border bg-card p-4"
          noValidate
          onSubmit={handleSave}>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="m-0 text-sm font-semibold">Review capture</h2>
            <span className="text-[11px] text-muted-foreground">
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
                className={cn(inputClass, "text-muted-foreground focus:text-foreground")}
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
                ? `Trimmed from ${draft.trimmedFrom.toLocaleString()} to ${CAPTURE_LIMITS.excerptMax.toLocaleString()} characters.`
                : `${draft.excerpt.length.toLocaleString()} / ${CAPTURE_LIMITS.excerptMax.toLocaleString()} characters`
            }>
            {({ id, invalid, describedBy }) => (
              <textarea
                id={id}
                className={cn(inputClass, "min-h-[132px] resize-y leading-5")}
                value={draft.excerpt}
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ excerpt: event.target.value })}
              />
            )}
          </Field>

          <Field label="Note" error={fieldErrors.note}>
            {({ id, invalid, describedBy }) => (
              <textarea
                id={id}
                className={cn(inputClass, "min-h-[60px] resize-y leading-5")}
                value={draft.note}
                placeholder="Why this matters (optional)"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ note: event.target.value })}
              />
            )}
          </Field>

          <Field label="Tags" error={fieldErrors.tags} hint="Separate with commas">
            {({ id, invalid, describedBy }) => (
              <input
                id={id}
                className={inputClass}
                value={draft.tagsInput}
                placeholder="pricing, competitors"
                aria-invalid={invalid}
                aria-describedby={describedBy}
                onChange={(event) => updateDraft({ tagsInput: event.target.value })}
              />
            )}
          </Field>

          {formError ? (
            <p role="alert" className="m-0 text-xs leading-5 text-destructive">
              {formError}
            </p>
          ) : null}

          <div className="flex justify-end gap-2 pt-1">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isSaving}
              onClick={() => {
                setDraft(null)
                setFieldErrors({})
                setFormError(null)
              }}>
              Discard
            </Button>
            <Button type="submit" size="sm" disabled={isSaving}>
              {isSaving ? <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> : null}
              {isSaving ? "Saving…" : "Save to workspace"}
            </Button>
          </div>
        </form>
      ) : null}

      <section aria-labelledby="saved-heading" className="grid gap-2">
        <div className="flex items-baseline gap-2 px-0.5">
          <h2 id="saved-heading" className="m-0 text-sm font-semibold">
            Saved captures
          </h2>
          <span className="text-sm tabular-nums text-muted-foreground">{savedCaptures.length}</span>
        </div>

        {savedCaptures.length > 0 ? (
          <ol className="m-0 list-none divide-y overflow-hidden rounded-lg border bg-card p-0">
            {savedCaptures.map((capture) => (
              <li key={capture.id} className="min-w-0 p-3.5">
                <div className="flex items-baseline justify-between gap-3">
                  <a
                    className="min-w-0 truncate text-[13px] font-medium text-foreground no-underline hover:text-primary"
                    href={capture.url}
                    target="_blank"
                    rel="noreferrer">
                    {capture.title || "Untitled page"}
                  </a>
                  <time
                    className="shrink-0 text-[11px] tabular-nums text-muted-foreground"
                    dateTime={capture.savedAt}>
                    {new Date(capture.savedAt).toLocaleTimeString([], {
                      hour: "numeric",
                      minute: "2-digit"
                    })}
                  </time>
                </div>
                <p className="m-0 mt-0.5 truncate text-[11px] text-muted-foreground">
                  {capture.siteName || hostnameOf(capture.url)}
                </p>
                <p className="m-0 mt-2 line-clamp-3 whitespace-pre-line text-[13px] leading-5 text-foreground/80">
                  {capture.text}
                </p>
                {capture.note ? (
                  <p className="m-0 mt-2 border-l-2 pl-2.5 text-xs leading-5 text-muted-foreground">
                    {capture.note}
                  </p>
                ) : null}
                {capture.tags?.length ? (
                  <p className="m-0 mt-2 flex flex-wrap gap-x-2 text-[11px] text-muted-foreground">
                    {capture.tags.map((tag) => (
                      <span key={tag}>#{tag}</span>
                    ))}
                  </p>
                ) : null}
                <div className="mt-2.5 flex items-center justify-between gap-2">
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
                    <Trash2 aria-hidden="true" className="size-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        ) : (
          <p className="m-0 rounded-lg border border-dashed px-4 py-6 text-center text-[13px] leading-5 text-muted-foreground">
            Highlight text on any page and press Ctrl/⌘ + Shift + Y.
          </p>
        )}
      </section>
    </main>
  )
}

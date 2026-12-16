import { useCallback, useEffect, useRef, useState } from "react"
import { AlertCircle, Check, Loader2, MessageSquareText, PanelRightOpen, RotateCcw } from "lucide-react"

import { Kbd, Wordmark } from "@/components/brand"
import { Button } from "@/components/ui/button"
import {
  AUTO_SAVE_DELAY_MS,
  CAPTURE_STORAGE_KEYS,
  readCaptureStorage,
  revertCapture,
  type PendingCapture,
  type SavedCapture
} from "@/utils/captureStorage"
import { deleteCapture } from "@/utils/api"
import { openChatPage } from "@/utils/config"

import "./style.css"

type PopupStatus =
  | "loading"
  | "pending"
  | "saved"
  | "reverted"
  | "empty"
  | "error"

type DisplayCapture = PendingCapture | SavedCapture

function SyncLine({ capture }: { capture: SavedCapture }) {
  if (capture.syncStatus === "synced") {
    return (
      <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
        <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
        Synced to your team workspace.
      </p>
    )
  }

  if (capture.syncStatus === "syncing") {
    return (
      <p className="m-0 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 aria-hidden="true" className="size-3 animate-spin" />
        Syncing to your workspace…
      </p>
    )
  }

  return (
    <p className="m-0 text-xs leading-5 text-destructive">
      Saved locally only{capture.syncError ? `: ${capture.syncError}` : "."} It
      retries from the side panel.
    </p>
  )
}

export default function CapturePopup() {
  const [status, setStatus] = useState<PopupStatus>("loading")
  const [capture, setCapture] = useState<DisplayCapture | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [remainingMs, setRemainingMs] = useState(AUTO_SAVE_DELAY_MS)
  const revertedCaptureId = useRef<string | null>(null)

  const refreshState = useCallback(async () => {
    const state = await readCaptureStorage()

    if (state.captureError) {
      setError(state.captureError)
      setCapture(null)
      setStatus("error")
      return
    }

    const pendingCapture =
      state.pendingCapture?.id === state.lastCaptureId
        ? state.pendingCapture
        : null

    if (pendingCapture) {
      setError(null)
      setCapture(pendingCapture)
      setRemainingMs(Math.max(0, pendingCapture.saveAt - Date.now()))
      setStatus("pending")
      return
    }

    const savedCapture = state.savedCaptures.find(
      (item) => item.id === state.lastCaptureId
    )

    if (savedCapture) {
      setError(null)
      setCapture(savedCapture)
      setStatus("saved")
      return
    }

    setCapture(null)
    setError(null)
    setStatus(revertedCaptureId.current ? "reverted" : "empty")
  }, [])

  useEffect(() => {
    void refreshState()

    const handleStorageChange = (
      changes: Record<string, chrome.storage.StorageChange>,
      areaName: string
    ) => {
      if (
        areaName === "local" &&
        Object.keys(changes).some((key) =>
          Object.values(CAPTURE_STORAGE_KEYS).includes(
            key as (typeof CAPTURE_STORAGE_KEYS)[keyof typeof CAPTURE_STORAGE_KEYS]
          )
        )
      ) {
        void refreshState()
      }
    }

    chrome.storage.onChanged.addListener(handleStorageChange)
    return () => chrome.storage.onChanged.removeListener(handleStorageChange)
  }, [refreshState])

  useEffect(() => {
    if (status !== "pending" || !capture || !("saveAt" in capture)) {
      return
    }

    const updateRemainingTime = () => {
      setRemainingMs(Math.max(0, capture.saveAt - Date.now()))
    }

    updateRemainingTime()
    const timer = window.setInterval(updateRemainingTime, 50)
    return () => window.clearInterval(timer)
  }, [capture, status])

  async function handleRevert() {
    if (!capture) {
      return
    }

    revertedCaptureId.current = capture.id
    const removed = await revertCapture(capture.id)
    if (removed?.remoteId) {
      // The auto-save and sync finished just before the click.
      await deleteCapture(removed.remoteId).catch(() => undefined)
    }
    setCapture(null)
    setStatus("reverted")
  }

  async function handleOpenSidePanel() {
    const currentWindow = await chrome.windows.getCurrent()

    if (currentWindow.id === undefined) {
      return
    }

    await chrome.sidePanel.open({ windowId: currentWindow.id })
    window.close()
  }

  const progress = Math.max(
    0,
    Math.min(100, (remainingMs / AUTO_SAVE_DELAY_MS) * 100)
  )
  const shortcut = navigator.platform.includes("Mac") ? "⌘⇧Y" : "Ctrl+Shift+Y"

  return (
    <main className="w-[340px] bg-background p-3.5 text-foreground">
      <header className="mb-3 flex items-center justify-between gap-3 px-0.5">
        <h1 className="m-0">
          <Wordmark />
        </h1>
        <Kbd>{shortcut}</Kbd>
      </header>

      {status === "loading" ? (
        <section className="rounded-lg border bg-card p-4 text-[13px] text-muted-foreground">
          Loading capture…
        </section>
      ) : null}

      {status === "pending" && capture ? (
        <section className="overflow-hidden rounded-lg border bg-card">
          <div className="p-3.5">
            <p className="m-0 truncate text-[13px] font-medium" title={capture.title}>
              {capture.title || "Untitled page"}
            </p>
            <p className="m-0 mt-0.5 truncate text-[11px] text-muted-foreground">{capture.url}</p>
            <blockquote className="m-0 mt-3 max-h-40 overflow-auto whitespace-pre-wrap border-l-2 border-primary/40 pl-3 text-[13px] leading-5 text-foreground/85">
              {capture.text}
            </blockquote>
          </div>

          <div className="h-0.5 bg-muted" aria-hidden="true">
            <div
              className="h-full bg-primary transition-[width] duration-75"
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="flex items-center justify-between gap-3 px-3.5 py-2.5">
            <span className="text-xs tabular-nums text-muted-foreground">
              Saving in {(remainingMs / 1000).toFixed(1)}s
            </span>
            <Button size="sm" variant="outline" type="button" onClick={handleRevert}>
              <RotateCcw aria-hidden="true" className="size-3.5" />
              Revert capture
            </Button>
          </div>
        </section>
      ) : null}

      {status === "saved" && capture ? (
        <section className="rounded-lg border bg-card p-3.5">
          <p className="m-0 flex items-center gap-1.5 text-[13px] font-medium">
            <Check aria-hidden="true" className="size-4 text-primary" />
            Saved to the sidebar
          </p>
          <p className="m-0 mt-2.5 line-clamp-4 whitespace-pre-wrap border-l-2 pl-3 text-[13px] leading-5 text-foreground/85">
            {capture.text}
          </p>
          <div className="mt-3">
            <SyncLine capture={capture as SavedCapture} />
          </div>
          <div className="mt-3.5 grid grid-cols-2 gap-2">
            <Button size="sm" variant="outline" type="button" onClick={handleOpenSidePanel}>
              <PanelRightOpen aria-hidden="true" className="size-3.5" />
              Saved captures
            </Button>
            <Button
              size="sm"
              type="button"
              onClick={() => void openChatPage().then(() => window.close())}>
              <MessageSquareText aria-hidden="true" className="size-3.5" />
              Ask
            </Button>
          </div>
        </section>
      ) : null}

      {status === "reverted" ? (
        <section className="rounded-lg border bg-card px-4 py-5 text-center">
          <p className="m-0 text-[13px] font-medium">Capture discarded</p>
          <p className="m-0 mt-1 text-xs text-muted-foreground">Nothing was saved.</p>
        </section>
      ) : null}

      {status === "empty" ? (
        <section className="rounded-lg border border-dashed bg-card px-4 py-5 text-center">
          <p className="m-0 text-[13px] font-medium">Highlight text to begin</p>
          <p className="m-0 mt-1 text-xs leading-5 text-muted-foreground">
            Select text on a page, then press <Kbd>{shortcut}</Kbd>
          </p>
        </section>
      ) : null}

      {status === "error" ? (
        <section className="flex items-start gap-2 rounded-lg border border-destructive/30 bg-destructive/5 p-3.5 text-[13px] leading-5 text-destructive">
          <AlertCircle aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          <p className="m-0">{error}</p>
        </section>
      ) : null}
    </main>
  )
}

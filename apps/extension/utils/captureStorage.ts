import type { CaptureType } from "@synthesize/shared"

export const AUTO_SAVE_DELAY_MS = 1500
export const MAX_SAVED_CAPTURES = 100

export const CAPTURE_STORAGE_KEYS = {
  pendingCapture: "pendingCapture",
  savedCaptures: "savedCaptures",
  lastCaptureId: "lastCaptureId",
  captureError: "captureError"
} as const

export type CaptureSource = {
  id: string
  title: string
  url: string
  text: string
  characterCount: number
  capturedAt: string
  siteName?: string
}

export type PendingCapture = CaptureSource & {
  saveAt: number
}

/**
 * syncing: being sent to the backend. synced: stored in the workspace.
 * failed (or missing, for captures saved before syncing existed): local only.
 */
export type SyncStatus = "syncing" | "synced" | "failed"

export type SavedCapture = CaptureSource & {
  savedAt: string
  captureType?: CaptureType
  note?: string
  tags?: string[]
  syncStatus?: SyncStatus
  syncError?: string
  /** Backend capture id once synced. */
  remoteId?: string
}

export type CaptureStorageState = {
  pendingCapture: PendingCapture | null
  savedCaptures: SavedCapture[]
  lastCaptureId: string | null
  captureError: string | null
}

export async function readCaptureStorage(): Promise<CaptureStorageState> {
  const values = await chrome.storage.local.get(
    Object.values(CAPTURE_STORAGE_KEYS)
  )

  return {
    pendingCapture:
      (values[CAPTURE_STORAGE_KEYS.pendingCapture] as PendingCapture) ?? null,
    savedCaptures:
      (values[CAPTURE_STORAGE_KEYS.savedCaptures] as SavedCapture[]) ?? [],
    lastCaptureId:
      (values[CAPTURE_STORAGE_KEYS.lastCaptureId] as string) ?? null,
    captureError:
      (values[CAPTURE_STORAGE_KEYS.captureError] as string) ?? null
  }
}

async function writeSavedCaptures(savedCaptures: SavedCapture[]) {
  await chrome.storage.local.set({
    [CAPTURE_STORAGE_KEYS.savedCaptures]: savedCaptures.slice(0, MAX_SAVED_CAPTURES)
  })
}

export async function commitPendingCapture(
  captureId: string
): Promise<SavedCapture | null> {
  const state = await readCaptureStorage()

  if (state.pendingCapture?.id !== captureId) {
    return null
  }

  const { saveAt: _saveAt, ...source } = state.pendingCapture
  const savedCapture: SavedCapture = {
    ...source,
    captureType: "selection",
    savedAt: new Date().toISOString(),
    syncStatus: "syncing"
  }

  await writeSavedCaptures([
    savedCapture,
    ...state.savedCaptures.filter((capture) => capture.id !== captureId)
  ])
  await chrome.storage.local.remove(CAPTURE_STORAGE_KEYS.pendingCapture)

  return savedCapture
}

/** Adds a capture that was reviewed in the side panel (already synced or not). */
export async function addSavedCapture(capture: SavedCapture): Promise<void> {
  const { savedCaptures } = await readCaptureStorage()
  await writeSavedCaptures([
    capture,
    ...savedCaptures.filter((item) => item.id !== capture.id)
  ])
}

export async function updateSavedCapture(
  captureId: string,
  patch: Partial<SavedCapture>
): Promise<SavedCapture | null> {
  const { savedCaptures } = await readCaptureStorage()
  let updated: SavedCapture | null = null

  const next = savedCaptures.map((capture) => {
    if (capture.id !== captureId) {
      return capture
    }
    updated = { ...capture, ...patch }
    return updated
  })

  if (updated) {
    await writeSavedCaptures(next)
  }

  return updated
}

export async function removeSavedCapture(captureId: string): Promise<void> {
  const { savedCaptures } = await readCaptureStorage()
  await writeSavedCaptures(
    savedCaptures.filter((capture) => capture.id !== captureId)
  )
}

export async function revertCapture(captureId: string): Promise<void> {
  const state = await readCaptureStorage()
  const savedCaptures = state.savedCaptures.filter(
    (capture) => capture.id !== captureId
  )

  await chrome.storage.local.set({
    [CAPTURE_STORAGE_KEYS.savedCaptures]: savedCaptures
  })

  if (state.pendingCapture?.id === captureId) {
    await chrome.storage.local.remove(CAPTURE_STORAGE_KEYS.pendingCapture)
  }

  if (state.lastCaptureId === captureId) {
    await chrome.storage.local.remove(CAPTURE_STORAGE_KEYS.lastCaptureId)
  }

  await chrome.action.setBadgeText({ text: "" })
}

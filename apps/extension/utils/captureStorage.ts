import type { CaptureType } from "@synthesize/shared"

import { withLock } from "./locks"

export const AUTO_SAVE_DELAY_MS = 1500
export const MAX_SAVED_CAPTURES = 100

export const CAPTURE_STORAGE_KEYS = {
  pendingCapture: "pendingCapture",
  savedCaptures: "savedCaptures",
  lastCaptureId: "lastCaptureId",
  captureError: "captureError"
} as const

/** Ids the user removed or reverted, so a sync in flight knows to undo itself. */
const REMOVED_IDS_KEY = "removedCaptureIds"
const MAX_REMOVED_IDS = 200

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

/**
 * The service worker, side panel and popup all rewrite the savedCaptures array.
 * A Web Lock (shared by every extension context) serializes those
 * read-modify-write cycles so one cannot overwrite another's change.
 */
function withSavedCapturesLock<T>(update: () => Promise<T>): Promise<T> {
  return withLock("synthesize:savedCaptures", update)
}

async function writeSavedCaptures(savedCaptures: SavedCapture[]) {
  await chrome.storage.local.set({
    [CAPTURE_STORAGE_KEYS.savedCaptures]: savedCaptures.slice(0, MAX_SAVED_CAPTURES)
  })
}

export function commitPendingCapture(captureId: string): Promise<SavedCapture | null> {
  return withSavedCapturesLock(async () => {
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
  })
}

/** Adds a capture that was reviewed in the side panel (already synced or not). */
export function addSavedCapture(capture: SavedCapture): Promise<void> {
  return withSavedCapturesLock(async () => {
    const { savedCaptures } = await readCaptureStorage()
    await writeSavedCaptures([
      capture,
      ...savedCaptures.filter((item) => item.id !== capture.id)
    ])
  })
}

/** Returns the updated capture, or null if it no longer exists. */
export function updateSavedCapture(
  captureId: string,
  patch: Partial<SavedCapture>
): Promise<SavedCapture | null> {
  return withSavedCapturesLock(async () => {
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
  })
}

async function rememberRemoval(captureId: string) {
  const values = await chrome.storage.local.get(REMOVED_IDS_KEY)
  const ids = (values[REMOVED_IDS_KEY] as string[]) ?? []
  await chrome.storage.local.set({
    [REMOVED_IDS_KEY]: [captureId, ...ids.filter((id) => id !== captureId)].slice(0, MAX_REMOVED_IDS)
  })
}

/** True if the user removed or reverted this capture (not merely evicted by the size cap). */
export async function wasRemovedByUser(captureId: string): Promise<boolean> {
  const values = await chrome.storage.local.get(REMOVED_IDS_KEY)
  return ((values[REMOVED_IDS_KEY] as string[]) ?? []).includes(captureId)
}

/** Removes a capture and returns it as it was at that moment (or null). */
export function removeSavedCapture(captureId: string): Promise<SavedCapture | null> {
  return withSavedCapturesLock(async () => {
    const { savedCaptures } = await readCaptureStorage()
    await rememberRemoval(captureId)
    await writeSavedCaptures(
      savedCaptures.filter((capture) => capture.id !== captureId)
    )
    return savedCaptures.find((capture) => capture.id === captureId) ?? null
  })
}

/** Discards a capture; returns the saved copy if it had already been saved. */
export function revertCapture(captureId: string): Promise<SavedCapture | null> {
  return withSavedCapturesLock(() => revertCaptureUnlocked(captureId))
}

async function revertCaptureUnlocked(captureId: string): Promise<SavedCapture | null> {
  const state = await readCaptureStorage()
  await rememberRemoval(captureId)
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

  return state.savedCaptures.find((capture) => capture.id === captureId) ?? null
}

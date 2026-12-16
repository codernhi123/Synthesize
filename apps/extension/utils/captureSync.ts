import {
  CAPTURE_LIMITS,
  clampUrl,
  truncateText,
  validateCaptureDraft,
  type CaptureDraft
} from "@synthesize/shared"

import { createCapture, deleteCapture, errorMessage } from "./api"
import { withLockIfAvailable } from "./locks"
import {
  readCaptureStorage,
  updateSavedCapture,
  wasRemovedByUser,
  type SavedCapture,
  type SyncStatus
} from "./captureStorage"

export function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "")
  } catch {
    return url
  }
}

export function draftFromSavedCapture(capture: SavedCapture): CaptureDraft {
  // Quick captures cannot be edited, so clamp what the page gave us to the
  // limits instead of letting validation fail on every retry.
  return {
    title: truncateText(capture.title.trim() || hostnameOf(capture.url), CAPTURE_LIMITS.titleMax),
    url: clampUrl(capture.url),
    excerpt: truncateText(capture.text, CAPTURE_LIMITS.excerptMax),
    note: capture.note,
    tags: capture.tags,
    siteName: capture.siteName,
    captureType: capture.captureType ?? "selection",
    capturedAt: capture.capturedAt
  }
}

/**
 * Sends a locally saved capture to the backend and records the outcome on it.
 * A per-capture Web Lock means only one extension context syncs a capture at a
 * time; another caller gets null right away. A lock held by a context that died
 * is released automatically, so a capture stuck in "syncing" can be picked up.
 */
export function syncSavedCapture(captureId: string): Promise<SavedCapture | null> {
  return withLockIfAvailable(`synthesize:sync:${captureId}`, () => syncLocked(captureId))
}

async function syncLocked(captureId: string): Promise<SavedCapture | null> {
  const { savedCaptures } = await readCaptureStorage()
  const capture = savedCaptures.find((item) => item.id === captureId)

  if (!capture || capture.syncStatus === "synced") {
    return capture ?? null
  }

  const validation = validateCaptureDraft(draftFromSavedCapture(capture))

  if (validation.ok === false) {
    return updateSavedCapture(captureId, {
      syncStatus: "failed",
      syncError: Object.values(validation.errors)[0]
    })
  }

  const marked = await updateSavedCapture(captureId, {
    syncStatus: "syncing",
    syncError: undefined
  })

  if (!marked) {
    return null // removed or reverted in the meantime
  }

  try {
    const record = await createCapture(validation.value)
    const synced = await updateSavedCapture(captureId, {
      syncStatus: "synced",
      syncError: undefined,
      remoteId: record.id
    })

    if (!synced && (await wasRemovedByUser(captureId))) {
      // Removed by the user while the request was in flight: remove it remotely
      // too. (A capture that only fell off the local size cap stays remote.)
      await deleteCapture(record.id).catch(() => undefined)
    }

    return synced
  } catch (error) {
    return updateSavedCapture(captureId, {
      syncStatus: "failed",
      syncError: errorMessage(error, "The capture could not be synced.")
    })
  }
}

/** Syncs every saved capture whose status is in `statuses` (missing counts as failed). */
export async function syncCapturesWithStatus(statuses: SyncStatus[]) {
  const { savedCaptures } = await readCaptureStorage()

  for (const capture of savedCaptures) {
    if (statuses.includes(capture.syncStatus ?? "failed")) {
      await syncSavedCapture(capture.id)
    }
  }
}

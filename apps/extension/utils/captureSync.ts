import {
  CAPTURE_LIMITS,
  validateCaptureDraft,
  type CaptureDraft
} from "@synthesize/shared"

import { createCapture, errorMessage } from "./api"
import {
  readCaptureStorage,
  updateSavedCapture,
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
  return {
    title: capture.title || hostnameOf(capture.url),
    url: capture.url,
    excerpt: capture.text.slice(0, CAPTURE_LIMITS.excerptMax),
    note: capture.note,
    tags: capture.tags,
    siteName: capture.siteName,
    captureType: capture.captureType ?? "selection",
    capturedAt: capture.capturedAt
  }
}

// Guards double-submits within one extension context (popup, panel or worker).
const inFlight = new Set<string>()

/** Sends a locally saved capture to the backend and records the outcome on it. */
export async function syncSavedCapture(
  captureId: string
): Promise<SavedCapture | null> {
  if (inFlight.has(captureId)) {
    return null
  }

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

  inFlight.add(captureId)

  try {
    await updateSavedCapture(captureId, {
      syncStatus: "syncing",
      syncError: undefined
    })
    const record = await createCapture(validation.value)
    return await updateSavedCapture(captureId, {
      syncStatus: "synced",
      syncError: undefined,
      remoteId: record.id
    })
  } catch (error) {
    return await updateSavedCapture(captureId, {
      syncStatus: "failed",
      syncError: errorMessage(error, "The capture could not be synced.")
    })
  } finally {
    inFlight.delete(captureId)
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

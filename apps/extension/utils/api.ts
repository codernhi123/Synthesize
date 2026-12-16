import type {
  ApiErrorResponse,
  ApiHealthResponse,
  CaptureDraft,
  CaptureRecord,
  ChatResponse,
  ChatTurn,
  CreateCaptureResponse,
  ListCapturesResponse
} from "@synthesize/shared"

import { API_BASE_URL, WORKSPACE_ID } from "./config"

/** A failed backend call, with the backend's error code and per-field messages when present. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number,
    readonly fields: Record<string, string> = {}
  ) {
    super(message)
    this.name = "ApiRequestError"
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  let response: Response

  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: init.body ? { "Content-Type": "application/json" } : undefined
    })
  } catch {
    throw new ApiRequestError(
      `Can't reach the Synthesize backend at ${API_BASE_URL}.`,
      "network_error",
      0
    )
  }

  if (response.status === 204) {
    return undefined as T
  }

  const body = await response.json().catch(() => null)

  if (!response.ok) {
    const error = (body as ApiErrorResponse | null)?.error
    throw new ApiRequestError(
      error?.message ?? `The backend returned HTTP ${response.status}.`,
      error?.code ?? "http_error",
      response.status,
      error?.fields
    )
  }

  return body as T
}

export async function checkHealth(): Promise<boolean> {
  try {
    const health = await request<ApiHealthResponse>("/health")
    return health.ok
  } catch {
    return false
  }
}

export async function createCapture(draft: CaptureDraft): Promise<CaptureRecord> {
  const { capture } = await request<CreateCaptureResponse>("/captures", {
    method: "POST",
    body: JSON.stringify({ ...draft, workspaceId: WORKSPACE_ID })
  })
  return capture
}

export async function listCaptures(): Promise<CaptureRecord[]> {
  const { captures } = await request<ListCapturesResponse>(
    `/captures?workspaceId=${encodeURIComponent(WORKSPACE_ID)}&limit=500`
  )
  return captures
}

export async function deleteCapture(captureId: string): Promise<void> {
  try {
    await request<void>(`/captures/${encodeURIComponent(captureId)}`, {
      method: "DELETE"
    })
  } catch (error) {
    // Already gone on the backend is the outcome we wanted.
    if (!(error instanceof ApiRequestError && error.status === 404)) {
      throw error
    }
  }
}

export async function askQuestion(
  question: string,
  history: ChatTurn[]
): Promise<ChatResponse> {
  return request<ChatResponse>("/chat", {
    method: "POST",
    body: JSON.stringify({ workspaceId: WORKSPACE_ID, question, history })
  })
}

export function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback
}

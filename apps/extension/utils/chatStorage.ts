import type { ChatSource } from "@synthesize/shared"

export const CONVERSATIONS_KEY = "conversations"
export const MAX_CONVERSATIONS = 50

export type ChatMessage = {
  id: string
  role: "user" | "assistant"
  content: string
  createdAt: string
  sources?: ChatSource[]
  feedback?: "up" | "down"
  /** The assistant turn is an error notice, not an answer. */
  error?: boolean
}

export type Conversation = {
  id: string
  title: string
  createdAt: string
  updatedAt: string
  messages: ChatMessage[]
}

export async function loadConversations(): Promise<Conversation[]> {
  const values = await chrome.storage.local.get(CONVERSATIONS_KEY)
  const conversations = (values[CONVERSATIONS_KEY] as Conversation[]) ?? []
  return [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function saveConversations(conversations: Conversation[]) {
  await chrome.storage.local.set({
    [CONVERSATIONS_KEY]: conversations.slice(0, MAX_CONVERSATIONS)
  })
}

export function titleFromQuestion(question: string): string {
  const line = question.trim().split("\n")[0]
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line
}

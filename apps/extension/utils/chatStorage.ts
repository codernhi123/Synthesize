import type { ChatSource } from "@synthesize/shared"

import { withLock } from "./locks"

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

function sortByRecent(conversations: Conversation[]): Conversation[] {
  return [...conversations].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
}

export async function loadConversations(): Promise<Conversation[]> {
  const values = await chrome.storage.local.get(CONVERSATIONS_KEY)
  return sortByRecent((values[CONVERSATIONS_KEY] as Conversation[]) ?? [])
}

/**
 * Applies `change` to the latest stored list under a lock shared by every chat
 * tab, so two open tabs never overwrite each other's conversations.
 */
function changeConversations(
  change: (conversations: Conversation[]) => Conversation[]
): Promise<Conversation[]> {
  return withLock("synthesize:conversations", async () => {
    const next = sortByRecent(change(await loadConversations())).slice(0, MAX_CONVERSATIONS)
    await chrome.storage.local.set({ [CONVERSATIONS_KEY]: next })
    return next
  })
}

export function upsertConversation(conversation: Conversation) {
  return changeConversations((all) => [
    conversation,
    ...all.filter((item) => item.id !== conversation.id)
  ])
}

/** No-op if the conversation was deleted in the meantime. */
export function updateConversation(
  id: string,
  update: (conversation: Conversation) => Conversation
) {
  return changeConversations((all) =>
    all.map((conversation) => (conversation.id === id ? update(conversation) : conversation))
  )
}

export function removeConversation(id: string) {
  return changeConversations((all) => all.filter((conversation) => conversation.id !== id))
}

/** Calls `listener` with the new list whenever any tab changes it. */
export function watchConversations(listener: (conversations: Conversation[]) => void) {
  const handle = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    const change = changes[CONVERSATIONS_KEY]
    if (area === "local" && change) {
      listener(sortByRecent((change.newValue as Conversation[]) ?? []))
    }
  }
  chrome.storage.onChanged.addListener(handle)
  return () => chrome.storage.onChanged.removeListener(handle)
}

export function titleFromQuestion(question: string): string {
  const line = question.trim().split("\n")[0]
  return line.length > 60 ? `${line.slice(0, 57).trimEnd()}…` : line
}

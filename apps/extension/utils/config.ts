import { DEFAULT_WORKSPACE_ID } from "@synthesize/shared"

// Set in apps/extension/.env (see .env.example). Plasmo inlines PLASMO_PUBLIC_* at build time.
export const API_BASE_URL = (
  process.env.PLASMO_PUBLIC_API_URL || "http://localhost:8000"
).replace(/\/+$/, "")

export const WORKSPACE_ID =
  process.env.PLASMO_PUBLIC_WORKSPACE_ID || DEFAULT_WORKSPACE_ID

export const CHAT_PAGE_PATH = "tabs/chat.html"

export function openChatPage() {
  return chrome.tabs.create({ url: chrome.runtime.getURL(CHAT_PAGE_PATH) })
}

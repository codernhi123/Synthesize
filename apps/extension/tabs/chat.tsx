import type { CaptureRecord, ChatSource, ChatTurn } from "@synthesize/shared"
import {
  AlertCircle,
  ArrowUp,
  BookOpen,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe2,
  History,
  Library,
  Loader2,
  Menu,
  MessageSquarePlus,
  RotateCcw,
  Search,
  Sparkles,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { AnswerContent } from "@/components/chat/AnswerContent"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { askQuestion, checkHealth, errorMessage, listCaptures } from "@/utils/api"
import {
  loadConversations,
  saveConversations,
  titleFromQuestion,
  type ChatMessage,
  type Conversation
} from "@/utils/chatStorage"
import { hostnameOf } from "@/utils/captureSync"

import "./chat.css"

const starterQuestions = [
  "What are the main themes across my captures?",
  "Which findings have the strongest evidence?",
  "Turn my captures into a one-page brief"
]

const followUps = [
  "Summarize this in three bullet points",
  "What evidence would weaken this conclusion?",
  "What should we capture next to fill the gaps?"
]

type Workspace = {
  online: boolean | null
  captures: CaptureRecord[]
}

function newId() {
  return crypto.randomUUID()
}

function startOfDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

function groupLabel(iso: string) {
  const days = (startOfDay(new Date()) - startOfDay(new Date(iso))) / 86_400_000
  if (days < 1) return "Today"
  if (days < 7) return "Last 7 days"
  return "Older"
}

function formatStamp(iso: string) {
  const date = new Date(iso)
  const time = date.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })
  return groupLabel(iso) === "Today"
    ? `Today, ${time}`
    : `${date.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`
}

function relativeTime(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`
  const days = Math.round(hours / 24)
  return `${days} day${days === 1 ? "" : "s"} ago`
}

function BrandMark({ compact = false }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-[#173f33] text-white shadow-sm">
        <Sparkles className="size-4" strokeWidth={2.2} />
      </div>
      {compact ? null : (
        <div>
          <p className="text-[15px] font-semibold tracking-[-0.02em] text-slate-950">
            Synthesize
          </p>
          <p className="text-[11px] font-medium text-slate-500">
            Research workspace
          </p>
        </div>
      )}
    </div>
  )
}

function AppSidebar({
  conversations,
  activeId,
  workspace,
  open,
  onClose,
  onNew,
  onSelect,
  onDelete
}: {
  conversations: Conversation[]
  activeId: string | null
  workspace: Workspace
  open: boolean
  onClose: () => void
  onNew: () => void
  onSelect: (id: string) => void
  onDelete: (id: string) => void
}) {
  const [query, setQuery] = useState("")
  const searchRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault()
        searchRef.current?.focus()
      }
    }
    window.addEventListener("keydown", handleKey)
    return () => window.removeEventListener("keydown", handleKey)
  }, [])

  const groups = useMemo(() => {
    const filtered = conversations.filter((conversation) =>
      conversation.title.toLowerCase().includes(query.trim().toLowerCase())
    )
    const byGroup = new Map<string, Conversation[]>()
    for (const conversation of filtered) {
      const label = groupLabel(conversation.updatedAt)
      byGroup.set(label, [...(byGroup.get(label) ?? []), conversation])
    }
    return [...byGroup.entries()]
  }, [conversations, query])

  return (
    <aside
      className={cn(
        "h-screen flex-col border-r border-slate-200/80 bg-white/95 px-3 py-4 backdrop-blur-xl lg:static lg:flex lg:bg-white/80",
        open ? "fixed inset-y-0 left-0 z-30 flex w-[270px] shadow-2xl lg:w-auto lg:shadow-none" : "hidden"
      )}>
      <div className="flex items-center justify-between px-2">
        <BrandMark />
        <Button
          aria-label="Close navigation"
          className="size-8 rounded-lg text-slate-500 hover:text-slate-900 lg:hidden"
          size="icon"
          variant="ghost"
          onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>

      <Button className="mt-6 w-full justify-start gap-2.5 rounded-xl shadow-sm" onClick={onNew}>
        <MessageSquarePlus className="size-4" />
        New conversation
      </Button>

      <label className="mt-3 flex h-10 w-full items-center gap-2 rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-500 shadow-sm focus-within:border-emerald-300">
        <Search className="size-4 shrink-0" />
        <input
          ref={searchRef}
          aria-label="Search conversations"
          className="min-w-0 flex-1 border-0 bg-transparent text-slate-900 outline-none placeholder:text-slate-500"
          placeholder="Search conversations"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <kbd className="rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-400">
          ⌘K
        </kbd>
      </label>

      <nav className="chat-scroll mt-6 min-h-0 flex-1 overflow-y-auto px-1" aria-label="Conversations">
        {groups.length === 0 ? (
          <p className="px-2 text-xs leading-5 text-slate-400">
            {query ? "No conversations match." : "Your conversations appear here."}
          </p>
        ) : null}
        {groups.map(([label, items]) => (
          <div className="mb-6" key={label}>
            <p className="mb-2 px-2 text-[10px] font-bold uppercase tracking-[0.14em] text-slate-400">
              {label}
            </p>
            <div className="space-y-1">
              {items.map((item) => {
                const active = item.id === activeId
                return (
                  <div
                    key={item.id}
                    className={cn(
                      "group flex items-center rounded-lg transition-colors",
                      active ? "bg-emerald-50" : "hover:bg-slate-100"
                    )}>
                    <button
                      type="button"
                      aria-current={active ? "page" : undefined}
                      onClick={() => onSelect(item.id)}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-2 px-2.5 py-2 text-left text-[13px] font-medium",
                        active ? "text-emerald-950" : "text-slate-600 group-hover:text-slate-950"
                      )}>
                      <History
                        className={cn(
                          "size-3.5 shrink-0",
                          active ? "text-emerald-700" : "text-slate-400"
                        )}
                      />
                      <span className="truncate">{item.title}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete conversation ${item.title}`}
                      onClick={() => onDelete(item.id)}
                      className="mr-1 hidden rounded p-1 text-slate-400 hover:bg-white hover:text-red-600 group-hover:block">
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                )
              })}
            </div>
          </div>
        ))}
      </nav>

      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
        <div className="flex items-center gap-2.5">
          <div className="grid size-8 place-items-center rounded-lg bg-violet-100 text-xs font-bold text-violet-700">
            DW
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-slate-900">Default workspace</p>
            <p className="flex items-center gap-1.5 text-[10px] text-slate-500">
              <span
                aria-hidden="true"
                className={cn(
                  "size-1.5 rounded-full",
                  workspace.online === null && "bg-slate-300",
                  workspace.online === true && "bg-emerald-500",
                  workspace.online === false && "bg-red-500"
                )}
              />
              {workspace.online === false
                ? "Backend offline"
                : `${workspace.captures.length} captures`}
            </p>
          </div>
        </div>
      </div>
    </aside>
  )
}

function ChatHeader({
  conversation,
  workspace,
  onOpenNav,
  onDelete
}: {
  conversation: Conversation | null
  workspace: Workspace
  onOpenNav: () => void
  onDelete: () => void
}) {
  return (
    <header className="flex h-16 shrink-0 items-center border-b border-slate-200/80 bg-white/80 px-4 backdrop-blur-xl sm:px-6">
      <div className="mr-3 flex lg:hidden">
        <Button aria-label="Open navigation" size="icon" variant="ghost" onClick={onOpenNav}>
          <Menu className="size-5" />
        </Button>
      </div>
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <h1 className="truncate text-sm font-semibold tracking-[-0.01em] text-slate-950 sm:text-[15px]">
            {conversation?.title ?? "New conversation"}
          </h1>
          {conversation ? (
            <span className="hidden items-center gap-1 rounded-full bg-emerald-50 px-2 py-1 text-[10px] font-semibold text-emerald-700 sm:inline-flex">
              <Check className="size-3" />
              Saved
            </span>
          ) : null}
        </div>
        <p className="mt-0.5 hidden text-[11px] text-slate-500 sm:block">
          Default workspace · {workspace.captures.length} workspace sources
        </p>
      </div>
      {conversation ? (
        <Button aria-label="Delete conversation" size="icon" variant="ghost" onClick={onDelete}>
          <Trash2 className="size-4" />
        </Button>
      ) : null}
    </header>
  )
}

function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <article className="flex justify-end gap-3">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-md bg-[#173f33] px-4 py-3 text-[14px] leading-6 text-white shadow-sm sm:max-w-[72%]">
        {message.content}
      </div>
      <div className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-900 text-[11px] font-bold text-white">
        You
      </div>
    </article>
  )
}

function AssistantAvatar() {
  return (
    <div className="grid size-8 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800 ring-1 ring-emerald-200">
      <Sparkles className="size-4" />
    </div>
  )
}

function AssistantMessage({
  message,
  onCite,
  onFeedback,
  onRetry
}: {
  message: ChatMessage
  onCite: (index: number) => void
  onFeedback: (feedback: "up" | "down") => void
  onRetry: () => void
}) {
  const [copied, setCopied] = useState(false)
  const sources = message.sources ?? []

  async function handleCopy() {
    await navigator.clipboard.writeText(message.content)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <article className="flex gap-3 sm:gap-4" aria-label="Synthesize answer">
      <AssistantAvatar />
      <div className="min-w-0 flex-1">
        <div className="mb-3 flex items-center gap-2">
          <p className="text-sm font-semibold text-slate-950">Synthesize</p>
          <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-medium text-slate-500">
            Research model
          </span>
        </div>

        {message.error ? (
          <div className="rounded-xl border border-red-200 bg-red-50 p-4" role="alert">
            <p className="flex items-start gap-2 text-[13px] leading-6 text-red-800">
              <AlertCircle className="mt-1 size-4 shrink-0" />
              {message.content}
            </p>
            <Button className="mt-3 gap-2" size="sm" variant="outline" onClick={onRetry}>
              <RotateCcw className="size-3.5" />
              Try again
            </Button>
          </div>
        ) : (
          <>
            <AnswerContent content={message.content} sources={sources} onCite={onCite} />
            <div className="mt-4 flex items-center gap-1">
              <Button
                aria-label={copied ? "Copied" : "Copy answer"}
                className="size-8"
                size="icon"
                variant="ghost"
                onClick={() => void handleCopy()}>
                {copied ? <Check className="size-3.5 text-emerald-700" /> : <Copy className="size-3.5" />}
              </Button>
              <Button
                aria-label="Helpful answer"
                aria-pressed={message.feedback === "up"}
                className={cn("size-8", message.feedback === "up" && "bg-emerald-50 text-emerald-700")}
                size="icon"
                variant="ghost"
                onClick={() => onFeedback("up")}>
                <ThumbsUp className="size-3.5" />
              </Button>
              <Button
                aria-label="Unhelpful answer"
                aria-pressed={message.feedback === "down"}
                className={cn("size-8", message.feedback === "down" && "bg-red-50 text-red-700")}
                size="icon"
                variant="ghost"
                onClick={() => onFeedback("down")}>
                <ThumbsDown className="size-3.5" />
              </Button>
              <span className="ml-2 text-[11px] text-slate-400">
                {sources.length
                  ? `Answered from ${sources.length} source${sources.length === 1 ? "" : "s"}`
                  : "No sources cited"}
              </span>
            </div>
          </>
        )}
      </div>
    </article>
  )
}

function ThinkingMessage() {
  return (
    <article className="flex gap-3 sm:gap-4" aria-live="polite">
      <AssistantAvatar />
      <div className="flex items-center gap-2 pt-1.5 text-[13px] text-slate-500">
        <Loader2 className="size-4 animate-spin text-emerald-700" />
        Searching your workspace…
      </div>
    </article>
  )
}

function EmptyState({
  workspace,
  onAsk
}: {
  workspace: Workspace
  onAsk: (question: string) => void
}) {
  const hasCaptures = workspace.captures.length > 0

  return (
    <div className="flex flex-col items-center pt-10 text-center sm:pt-16">
      <BrandMark compact />
      <h2 className="mt-5 text-xl font-semibold tracking-[-0.02em] text-slate-950">
        Ask across your captures
      </h2>
      <p className="mt-2 max-w-md text-[13px] leading-6 text-slate-500">
        {workspace.online === false
          ? "The Synthesize backend is offline. Start it, then reload this page."
          : hasCaptures
            ? "Answers cite the pages your team captured, so you can check every claim."
            : "Your workspace has no captures yet. Highlight text on any page and press Ctrl/⌘ + Shift + Y, then come back here."}
      </p>
      {hasCaptures ? (
        <div className="mt-6 grid w-full max-w-lg gap-2">
          {starterQuestions.map((question) => (
            <button
              type="button"
              key={question}
              onClick={() => onAsk(question)}
              className="flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-3 text-left text-[13px] font-medium text-slate-600 shadow-sm transition-colors hover:border-emerald-200 hover:bg-emerald-50/50 hover:text-emerald-900">
              <Sparkles className="size-3.5 shrink-0 text-emerald-600" />
              {question}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  )
}

function Composer({
  value,
  disabled,
  onChange,
  onSend,
  inputRef
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
  onSend: () => void
  inputRef: React.RefObject<HTMLTextAreaElement | null>
}) {
  const canSend = value.trim().length > 0 && !disabled

  return (
    <div className="shrink-0 border-t border-slate-200/80 bg-white/85 px-3 py-3 backdrop-blur-xl sm:px-6 sm:py-4">
      <form
        className="mx-auto max-w-3xl"
        onSubmit={(event) => {
          event.preventDefault()
          if (canSend) onSend()
        }}>
        <div className="rounded-2xl border border-slate-200 bg-white p-2 shadow-[0_12px_35px_rgba(15,23,42,0.08)] ring-1 ring-slate-950/[0.02] transition-shadow focus-within:border-emerald-300 focus-within:shadow-[0_14px_40px_rgba(16,94,70,0.12)]">
          <textarea
            ref={inputRef}
            aria-label="Message Synthesize"
            className="min-h-[76px] w-full resize-none border-0 bg-transparent px-3 py-2 text-sm leading-6 text-slate-900 outline-none placeholder:text-slate-400"
            placeholder="Ask across your workspace sources..."
            rows={2}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault()
                if (canSend) onSend()
              }
            }}
          />
          <div className="flex items-center gap-1 px-1 pb-1">
            <span className="ml-1 hidden items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-[11px] font-medium text-slate-600 sm:flex">
              <Globe2 className="size-3.5 text-emerald-700" />
              Workspace sources
            </span>
            <div className="ml-auto flex items-center gap-2">
              <span className="hidden text-[10px] text-slate-400 sm:block">
                Enter to send · Shift + Enter for a new line
              </span>
              <Button
                aria-label="Send message"
                className="size-9 rounded-xl"
                size="icon"
                type="submit"
                disabled={!canSend}>
                <ArrowUp className="size-4" strokeWidth={2.4} />
              </Button>
            </div>
          </div>
        </div>
        <p className="mt-2 text-center text-[10px] text-slate-400">
          Synthesize can make mistakes. Check cited sources before making decisions.
        </p>
      </form>
    </div>
  )
}

function SourcePanel({
  workspace,
  message,
  highlighted,
  onFollowUp
}: {
  workspace: Workspace
  message: ChatMessage | null
  highlighted: number | null
  onFollowUp: (question: string) => void
}) {
  const sources = message?.sources ?? []
  const indexed = workspace.captures.filter((capture) => capture.status === "indexed").length
  const latest = workspace.captures[0]?.createdAt
  const sourceRefs = useRef(new Map<number, HTMLAnchorElement>())

  useEffect(() => {
    if (highlighted !== null) {
      sourceRefs.current.get(highlighted)?.scrollIntoView({ behavior: "smooth", block: "nearest" })
    }
  }, [highlighted])

  return (
    <aside className="chat-scroll hidden h-screen overflow-y-auto border-l border-slate-200/80 bg-[#fbfcfa] px-5 py-5 xl:block">
      <h2 className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">
        Conversation context
      </h2>

      <section className="mt-5 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="grid size-9 shrink-0 place-items-center rounded-xl bg-emerald-100 text-emerald-800">
            <Library className="size-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-950">Default workspace</p>
            <p className="mt-1 text-[11px] leading-4 text-slate-500">
              {workspace.online === false
                ? "Backend offline"
                : `${workspace.captures.length} sources${latest ? ` · Updated ${relativeTime(latest)}` : ""}`}
            </p>
          </div>
        </div>
        <div className="mt-4 grid grid-cols-2 gap-2">
          <div className="rounded-lg bg-slate-50 p-2.5">
            <p className="text-lg font-semibold tracking-tight text-slate-950">
              {workspace.captures.length}
            </p>
            <p className="text-[10px] text-slate-500">Captures</p>
          </div>
          <div className="rounded-lg bg-slate-50 p-2.5">
            <p className="text-lg font-semibold tracking-tight text-slate-950">{indexed}</p>
            <p className="text-[10px] text-slate-500">Searchable</p>
          </div>
        </div>
      </section>

      <section className="mt-7">
        <h2 className="mb-3 text-xs font-bold text-slate-900">Sources in this answer</h2>
        {sources.length === 0 ? (
          <p className="rounded-xl border border-dashed border-slate-300 p-3 text-[11px] leading-5 text-slate-500">
            Cited captures appear here after you ask a question.
          </p>
        ) : null}
        <div className="space-y-2.5">
          {sources.map((source: ChatSource) => (
            <a
              key={source.index}
              ref={(node) => {
                if (node) sourceRefs.current.set(source.index, node)
                else sourceRefs.current.delete(source.index)
              }}
              href={source.url}
              target="_blank"
              rel="noreferrer"
              className={cn(
                "group block w-full rounded-xl border bg-white p-3 text-left no-underline shadow-sm transition-all hover:-translate-y-0.5 hover:border-emerald-200 hover:shadow-md",
                highlighted === source.index
                  ? "border-emerald-400 ring-2 ring-emerald-200"
                  : "border-slate-200"
              )}>
              <div className="flex items-start gap-2.5">
                <span className="grid size-6 shrink-0 place-items-center rounded-md bg-emerald-50 text-[10px] font-bold text-emerald-700">
                  {source.index}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400">
                    <Globe2 className="size-3" />
                    {source.siteName || hostnameOf(source.url)}
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs font-semibold leading-5 text-slate-800 group-hover:text-emerald-900">
                    {source.title}
                  </p>
                  <p className="mt-1.5 line-clamp-3 text-[11px] leading-4 text-slate-500">
                    {source.snippet}
                  </p>
                </div>
                <ExternalLink className="size-3.5 shrink-0 text-slate-300 group-hover:text-emerald-600" />
              </div>
            </a>
          ))}
        </div>
      </section>

      {message ? (
        <>
          <section className="mt-7">
            <h2 className="mb-3 text-xs font-bold text-slate-900">Suggested follow-ups</h2>
            <div className="space-y-2">
              {followUps.map((suggestion) => (
                <button
                  type="button"
                  key={suggestion}
                  onClick={() => onFollowUp(suggestion)}
                  className="flex w-full items-start gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-left text-[11px] font-medium leading-5 text-slate-600 transition-colors hover:border-emerald-200 hover:bg-emerald-50/50 hover:text-emerald-900">
                  <Sparkles className="mt-0.5 size-3.5 shrink-0 text-emerald-600" />
                  {suggestion}
                </button>
              ))}
            </div>
          </section>

          <section className="mt-7 rounded-xl border border-dashed border-slate-300 p-3">
            <div className="flex items-center gap-2 text-[11px] font-semibold text-slate-700">
              <FileText className="size-3.5 text-slate-500" />
              Answer details
            </div>
            <div className="mt-3 space-y-2 text-[10px] text-slate-500">
              <div className="flex justify-between">
                <span>Generated</span>
                <span className="font-medium text-slate-700">{relativeTime(message.createdAt)}</span>
              </div>
              <div className="flex justify-between">
                <span>Source coverage</span>
                <span className="font-medium text-slate-700">
                  {sources.length} of {workspace.captures.length}
                </span>
              </div>
            </div>
          </section>
        </>
      ) : (
        <section className="mt-7 rounded-xl border border-emerald-200 bg-emerald-50/80 p-4">
          <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[0.1em] text-emerald-800">
            <BookOpen className="size-3.5" />
            How answers work
          </p>
          <p className="mt-2 text-[12px] leading-5 text-emerald-950">
            Synthesize searches the captures in this workspace, answers only from
            them, and numbers each claim so you can open the original page.
          </p>
        </section>
      )}
    </aside>
  )
}

function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [input, setInput] = useState("")
  const [pending, setPending] = useState(false)
  const [navOpen, setNavOpen] = useState(false)
  const [workspace, setWorkspace] = useState<Workspace>({ online: null, captures: [] })
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<number | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  const active = conversations.find((conversation) => conversation.id === activeId) ?? null
  const messages = active?.messages ?? []

  const refreshWorkspace = useCallback(async () => {
    const online = await checkHealth()
    let captures: CaptureRecord[] = []
    if (online) {
      captures = await listCaptures().catch(() => [])
    }
    setWorkspace({ online, captures })
  }, [])

  useEffect(() => {
    void loadConversations().then((loaded) => {
      setConversations(loaded)
      setActiveId(loaded[0]?.id ?? null)
    })
    void refreshWorkspace()
  }, [refreshWorkspace])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [messages.length, pending])

  const selectedMessage = useMemo(() => {
    const assistantMessages = messages.filter(
      (message) => message.role === "assistant" && !message.error
    )
    return (
      assistantMessages.find((message) => message.id === selectedMessageId) ??
      assistantMessages[assistantMessages.length - 1] ??
      null
    )
  }, [messages, selectedMessageId])

  function persist(next: Conversation[]) {
    const sorted = [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    setConversations(sorted)
    void saveConversations(sorted)
    return sorted
  }

  function updateConversation(id: string, update: (conversation: Conversation) => Conversation) {
    setConversations((current) => {
      const next = current
        .map((conversation) => (conversation.id === id ? update(conversation) : conversation))
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      void saveConversations(next)
      return next
    })
  }

  async function ask(question: string, base: Conversation | null) {
    const trimmed = question.trim()
    if (!trimmed || pending) return

    const now = new Date().toISOString()
    const userMessage: ChatMessage = { id: newId(), role: "user", content: trimmed, createdAt: now }
    const conversation: Conversation = base
      ? { ...base, updatedAt: now, messages: [...base.messages, userMessage] }
      : { id: newId(), title: titleFromQuestion(trimmed), createdAt: now, updatedAt: now, messages: [userMessage] }

    persist([conversation, ...conversations.filter((item) => item.id !== conversation.id)])
    setActiveId(conversation.id)
    setInput("")
    setPending(true)
    setHighlighted(null)
    setSelectedMessageId(null)

    const history: ChatTurn[] = (base?.messages ?? [])
      .filter((message) => !message.error)
      .map(({ role, content }) => ({ role, content }))

    let reply: ChatMessage
    try {
      const response = await askQuestion(trimmed, history)
      reply = {
        id: newId(),
        role: "assistant",
        content: response.answer,
        sources: response.sources,
        createdAt: new Date().toISOString()
      }
      setWorkspace((current) => ({ ...current, online: true }))
    } catch (error) {
      reply = {
        id: newId(),
        role: "assistant",
        content: errorMessage(error, "Something went wrong while answering."),
        error: true,
        createdAt: new Date().toISOString()
      }
    } finally {
      setPending(false)
    }

    updateConversation(conversation.id, (current) => ({
      ...current,
      updatedAt: reply.createdAt,
      messages: [...current.messages, reply]
    }))
    inputRef.current?.focus()
  }

  function retryLast() {
    if (!active) return
    const lastUser = [...active.messages].reverse().find((message) => message.role === "user")
    if (!lastUser) return
    // Drop the failed turn (question + error) and ask again in the same conversation.
    const index = active.messages.lastIndexOf(lastUser)
    void ask(lastUser.content, { ...active, messages: active.messages.slice(0, index) })
  }

  function deleteConversation(id: string) {
    const next = persist(conversations.filter((conversation) => conversation.id !== id))
    if (id === activeId) {
      setActiveId(next[0]?.id ?? null)
    }
  }

  function startNew() {
    setActiveId(null)
    setNavOpen(false)
    setInput("")
    inputRef.current?.focus()
  }

  return (
    <div className="chat-shell min-h-screen bg-[#f7f8f5] text-slate-900">
      {navOpen ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-20 bg-slate-950/20 lg:hidden"
          onClick={() => setNavOpen(false)}
        />
      ) : null}
      <AppSidebar
        conversations={conversations}
        activeId={activeId}
        workspace={workspace}
        open={navOpen}
        onClose={() => setNavOpen(false)}
        onNew={startNew}
        onSelect={(id) => {
          setActiveId(id)
          setNavOpen(false)
          setSelectedMessageId(null)
          setHighlighted(null)
        }}
        onDelete={deleteConversation}
      />
      <main className="flex h-screen min-w-0 flex-col bg-[#f8faf8]">
        <ChatHeader
          conversation={active}
          workspace={workspace}
          onOpenNav={() => setNavOpen(true)}
          onDelete={() => active && deleteConversation(active.id)}
        />
        <section className="chat-scroll min-h-0 flex-1 overflow-y-auto px-4 py-8 sm:px-6 sm:py-10">
          <div className="mx-auto max-w-3xl space-y-9">
            {messages.length === 0 && !pending ? (
              <EmptyState workspace={workspace} onAsk={(question) => void ask(question, null)} />
            ) : (
              <div className="flex items-center justify-center gap-3">
                <span className="h-px flex-1 bg-slate-200" />
                <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-slate-400">
                  {formatStamp(active?.createdAt ?? new Date().toISOString())}
                </span>
                <span className="h-px flex-1 bg-slate-200" />
              </div>
            )}
            {messages.map((message) =>
              message.role === "user" ? (
                <UserMessage key={message.id} message={message} />
              ) : (
                <AssistantMessage
                  key={message.id}
                  message={message}
                  onRetry={retryLast}
                  onCite={(index) => {
                    setSelectedMessageId(message.id)
                    setHighlighted(index)
                    const source = message.sources?.find((item) => item.index === index)
                    if (source && window.innerWidth < 1280) {
                      window.open(source.url, "_blank", "noopener")
                    }
                  }}
                  onFeedback={(feedback) =>
                    active &&
                    updateConversation(active.id, (current) => ({
                      ...current,
                      messages: current.messages.map((item) =>
                        item.id === message.id
                          ? { ...item, feedback: item.feedback === feedback ? undefined : feedback }
                          : item
                      )
                    }))
                  }
                />
              )
            )}
            {pending ? <ThinkingMessage /> : null}
            <div ref={bottomRef} />
          </div>
        </section>
        <Composer
          value={input}
          disabled={pending}
          inputRef={inputRef}
          onChange={setInput}
          onSend={() => void ask(input, active)}
        />
      </main>
      <SourcePanel
        workspace={workspace}
        message={selectedMessage}
        highlighted={selectedMessage?.id === selectedMessageId ? highlighted : null}
        onFollowUp={(question) => void ask(question, active)}
      />
    </div>
  )
}

export default ChatPage

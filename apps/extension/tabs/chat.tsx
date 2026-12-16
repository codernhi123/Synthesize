import {
  CHAT_LIMITS,
  codePointLength,
  type CaptureRecord,
  type ChatSource,
  type ChatTurn
} from "@synthesize/shared"
import {
  AlertCircle,
  ArrowRight,
  ArrowUp,
  Check,
  Copy,
  Menu,
  Plus,
  RotateCcw,
  Search,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X
} from "lucide-react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"

import { LogoMark, Wordmark } from "@/components/brand"
import { AnswerContent } from "@/components/chat/AnswerContent"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import {
  ApiRequestError,
  askQuestion,
  checkHealth,
  errorMessage,
  listCaptures
} from "@/utils/api"
import { hostnameOf } from "@/utils/captureSync"
import {
  loadConversations,
  removeConversation,
  titleFromQuestion,
  updateConversation,
  upsertConversation,
  watchConversations,
  type ChatMessage,
  type Conversation
} from "@/utils/chatStorage"

import "../style.css"
import "./chat.css"

const starterQuestions = [
  "What are the main themes across my captures?",
  "Which findings have the strongest evidence?",
  "Turn my captures into a one-page brief"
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
  if (days < 7) return "Previous 7 days"
  return "Older"
}

function relativeTime(iso: string) {
  const minutes = Math.round((Date.now() - new Date(iso).getTime()) / 60_000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  return `${days} d ago`
}

function StatusDot({ online }: { online: boolean | null }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "size-1.5 shrink-0 rounded-full",
        online === null && "bg-muted-foreground/40",
        online === true && "bg-success",
        online === false && "bg-destructive"
      )}
    />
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
        "h-screen flex-col border-r bg-background px-3 pb-3 pt-4 lg:static lg:flex",
        open ? "fixed inset-y-0 left-0 z-30 flex w-[264px] shadow-xl lg:w-auto lg:shadow-none" : "hidden"
      )}>
      <div className="flex items-center justify-between px-1.5">
        <Wordmark />
        <Button
          aria-label="Close navigation"
          className="size-8 lg:hidden"
          size="icon"
          variant="ghost"
          onClick={onClose}>
          <X className="size-4" />
        </Button>
      </div>

      <Button className="mt-5 w-full justify-start" variant="outline" size="sm" onClick={onNew}>
        <Plus className="size-4" />
        New conversation
      </Button>

      <label className="mt-2 flex h-8 items-center gap-2 rounded-md px-2.5 text-muted-foreground focus-within:bg-card focus-within:ring-1 focus-within:ring-border">
        <Search className="size-3.5 shrink-0" />
        <input
          ref={searchRef}
          aria-label="Search conversations"
          className="min-w-0 flex-1 border-0 bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground"
          placeholder="Search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <span className="text-[11px]">⌘K</span>
      </label>

      <nav className="scroll-thin mt-4 min-h-0 flex-1 overflow-y-auto" aria-label="Conversations">
        {groups.length === 0 ? (
          <p className="px-2.5 text-xs leading-5 text-muted-foreground">
            {query ? "No conversations match." : "Conversations you start appear here."}
          </p>
        ) : null}
        {groups.map(([label, items]) => (
          <div className="mb-4" key={label}>
            <p className="mb-1 px-2.5 text-[11px] font-medium text-muted-foreground">{label}</p>
            {items.map((item) => {
              const active = item.id === activeId
              return (
                <div
                  key={item.id}
                  className={cn(
                    "group flex items-center rounded-md",
                    active ? "bg-accent text-accent-foreground" : "text-foreground/80 hover:bg-muted"
                  )}>
                  <button
                    type="button"
                    aria-current={active ? "page" : undefined}
                    onClick={() => onSelect(item.id)}
                    className="min-w-0 flex-1 truncate px-2.5 py-1.5 text-left text-[13px]">
                    {item.title}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete conversation ${item.title}`}
                    onClick={() => onDelete(item.id)}
                    className="mr-1 hidden rounded p-1 text-muted-foreground hover:text-destructive group-hover:block">
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
              )
            })}
          </div>
        ))}
      </nav>

      <div className="flex items-center gap-2 border-t px-2.5 pt-3 text-xs">
        <StatusDot online={workspace.online} />
        <span className="truncate font-medium text-foreground">Default workspace</span>
        <span className="ml-auto shrink-0 text-muted-foreground">
          {workspace.online === false ? "Offline" : `${workspace.captures.length} captures`}
        </span>
      </div>
    </aside>
  )
}

function UserMessage({ message }: { message: ChatMessage }) {
  return (
    <div className="flex justify-end">
      <p className="m-0 max-w-[80%] whitespace-pre-wrap rounded-lg bg-secondary px-3.5 py-2 text-[14px] leading-6 text-secondary-foreground">
        {message.content}
      </p>
    </div>
  )
}

function AssistantMessage({
  message,
  activeCitation,
  onCite,
  onFeedback,
  onRetry
}: {
  message: ChatMessage
  activeCitation: number | null
  onCite: (index: number) => void
  onFeedback: (feedback: "up" | "down") => void
  onRetry?: () => void
}) {
  const [copied, setCopied] = useState(false)
  const sources = message.sources ?? []

  if (message.error) {
    return (
      <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3.5">
        <p className="m-0 flex items-start gap-2 text-[13px] leading-5 text-destructive">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          {message.content}
        </p>
        {onRetry ? (
          <Button className="mt-3" size="sm" variant="outline" onClick={onRetry}>
            <RotateCcw className="size-3.5" />
            Try again
          </Button>
        ) : null}
      </div>
    )
  }

  async function handleCopy() {
    await navigator.clipboard.writeText(message.content)
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1500)
  }

  return (
    <article aria-label="Synthesize answer">
      <AnswerContent
        content={message.content}
        sources={sources}
        activeCitation={activeCitation}
        onCite={onCite}
      />
      <div className="mt-3 flex items-center gap-0.5 text-muted-foreground">
        <Button
          aria-label={copied ? "Copied" : "Copy answer"}
          className="size-7"
          size="icon"
          variant="ghost"
          onClick={() => void handleCopy()}>
          {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
        </Button>
        <Button
          aria-label="Helpful answer"
          aria-pressed={message.feedback === "up"}
          className={cn("size-7", message.feedback === "up" && "text-primary")}
          size="icon"
          variant="ghost"
          onClick={() => onFeedback("up")}>
          <ThumbsUp className="size-3.5" />
        </Button>
        <Button
          aria-label="Unhelpful answer"
          aria-pressed={message.feedback === "down"}
          className={cn("size-7", message.feedback === "down" && "text-destructive")}
          size="icon"
          variant="ghost"
          onClick={() => onFeedback("down")}>
          <ThumbsDown className="size-3.5" />
        </Button>
        <span className="ml-2 text-xs">
          {sources.length
            ? `${sources.length} source${sources.length === 1 ? "" : "s"} cited`
            : "No sources cited"}
        </span>
      </div>
    </article>
  )
}

function ThinkingMessage() {
  return (
    <p className="m-0 flex items-center gap-2 text-[13px] text-muted-foreground" aria-live="polite">
      <span className="flex gap-1" aria-hidden="true">
        {[0, 150, 300].map((delay) => (
          <span
            key={delay}
            className="size-1.5 animate-pulse rounded-full bg-muted-foreground/60"
            style={{ animationDelay: `${delay}ms` }}
          />
        ))}
      </span>
      Searching your workspace
    </p>
  )
}

function EmptyState({
  workspace,
  disabled,
  onAsk
}: {
  workspace: Workspace
  disabled: boolean
  onAsk: (question: string) => void
}) {
  const hasCaptures = workspace.captures.length > 0

  return (
    <div className="pt-[12vh]">
      <LogoMark className="size-9" />
      <h2 className="mt-5 text-xl font-semibold tracking-[-0.015em] text-foreground">
        Ask across your captures
      </h2>
      <p className="mt-1.5 max-w-md text-[14px] leading-6 text-muted-foreground">
        {workspace.online === false
          ? "The Synthesize backend is offline. Start it, then reload this page."
          : hasCaptures
            ? "Answers come only from pages your team captured, and every claim links to its source."
            : "Nothing is captured yet. Highlight text on any page and press Ctrl/⌘ + Shift + Y, then come back."}
      </p>
      {hasCaptures ? (
        <ul className="m-0 mt-7 grid max-w-lg list-none gap-1.5 p-0">
          {starterQuestions.map((question) => (
            <li key={question}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onAsk(question)}
                className="group flex w-full items-center justify-between gap-3 rounded-md border bg-card px-3.5 py-2.5 text-left text-[13px] text-foreground/85 transition-colors hover:border-input hover:text-foreground disabled:pointer-events-none disabled:opacity-50">
                {question}
                <ArrowRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
              </button>
            </li>
          ))}
        </ul>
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
  const length = codePointLength(value.trim())
  const tooLong = length > CHAT_LIMITS.questionMax
  const canSend = length > 0 && !tooLong && !disabled

  return (
    <form
      className="mx-auto w-full max-w-[720px] px-5 pb-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (canSend) onSend()
      }}>
      <div className="flex items-end gap-2 rounded-lg border border-input bg-card p-2 pl-3.5 shadow-sm transition-shadow focus-within:border-ring/50 focus-within:ring-2 focus-within:ring-ring/10">
        <textarea
          ref={inputRef}
          aria-label="Message Synthesize"
          className="max-h-48 min-h-[44px] flex-1 resize-none border-0 bg-transparent py-1.5 text-[14px] leading-6 text-foreground outline-none placeholder:text-muted-foreground"
          placeholder="Ask about your captures"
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
        <Button
          aria-label="Send message"
          className="size-8 shrink-0"
          size="icon"
          type="submit"
          disabled={!canSend}>
          <ArrowUp className="size-4" />
        </Button>
      </div>
      <p className="mt-2 flex justify-between gap-4 px-1 text-[11px] text-muted-foreground">
        {tooLong ? (
          <span role="alert" className="text-destructive">
            Questions are limited to {CHAT_LIMITS.questionMax.toLocaleString()} characters (
            {length.toLocaleString()} now).
          </span>
        ) : (
          <span>Answers can be wrong. Check the cited sources.</span>
        )}
        <span className="hidden sm:inline">Enter to send · Shift + Enter for a new line</span>
      </p>
    </form>
  )
}

function SourcePanel({
  workspace,
  message,
  highlighted
}: {
  workspace: Workspace
  message: ChatMessage | null
  highlighted: number | null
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
    <aside className="hidden h-screen flex-col border-l bg-background xl:flex">
      <div className="flex h-14 shrink-0 items-center gap-2 border-b px-5">
        <h2 className="text-sm font-semibold">Sources</h2>
        {sources.length ? (
          <span className="text-sm text-muted-foreground">{sources.length}</span>
        ) : null}
      </div>

      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto p-3">
        {sources.length === 0 ? (
          <p className="px-2 py-1 text-[13px] leading-5 text-muted-foreground">
            The captures an answer cites are listed here, linked to the original page.
          </p>
        ) : null}
        <ol className="m-0 grid list-none gap-1 p-0">
          {sources.map((source: ChatSource) => (
            <li key={source.index}>
              <a
                ref={(node) => {
                  if (node) sourceRefs.current.set(source.index, node)
                  else sourceRefs.current.delete(source.index)
                }}
                href={source.url}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  "block rounded-md border p-3 no-underline transition-colors",
                  highlighted === source.index
                    ? "border-ring/40 bg-card shadow-sm"
                    : "border-transparent hover:border-border hover:bg-card"
                )}>
                <span className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <span className="grid h-[18px] min-w-[18px] place-items-center rounded bg-accent px-1 font-semibold tabular-nums text-accent-foreground">
                    {source.index}
                  </span>
                  <span className="truncate">{source.siteName || hostnameOf(source.url)}</span>
                </span>
                <span className="mt-1.5 block text-[13px] font-medium leading-5 text-foreground">
                  {source.title}
                </span>
                <span className="mt-1 line-clamp-3 block text-xs leading-[1.125rem] text-muted-foreground">
                  {source.snippet}
                </span>
              </a>
            </li>
          ))}
        </ol>
      </div>

      <dl className="m-0 grid shrink-0 grid-cols-2 gap-3 border-t px-5 py-4 text-xs">
        <div>
          <dt className="text-muted-foreground">Captures</dt>
          <dd className="m-0 mt-0.5 font-medium tabular-nums">{workspace.captures.length}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Searchable</dt>
          <dd className="m-0 mt-0.5 font-medium tabular-nums">{indexed}</dd>
        </div>
        {latest ? (
          <p className="col-span-2 m-0 text-muted-foreground">Last capture {relativeTime(latest)}</p>
        ) : null}
      </dl>
    </aside>
  )
}

function ChatPage() {
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [input, setInput] = useState("")
  // The conversation waiting for an answer; one question at a time.
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [navOpen, setNavOpen] = useState(false)
  const [workspace, setWorkspace] = useState<Workspace>({ online: null, captures: [] })
  const [selectedMessageId, setSelectedMessageId] = useState<string | null>(null)
  const [highlighted, setHighlighted] = useState<number | null>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const bottomRef = useRef<HTMLDivElement>(null)

  const active = conversations.find((conversation) => conversation.id === activeId) ?? null
  const messages = active?.messages ?? []
  const pending = pendingId !== null
  const pendingHere = pending && pendingId === activeId

  const refreshWorkspace = useCallback(async () => {
    const online = await checkHealth()
    const captures = online ? await listCaptures().catch(() => []) : []
    setWorkspace({ online, captures })
  }, [])

  useEffect(() => {
    void loadConversations().then((loaded) => {
      setConversations(loaded)
      setActiveId(loaded[0]?.id ?? null)
    })
    void refreshWorkspace()
    // Other chat tabs write to the same list.
    return watchConversations(setConversations)
  }, [refreshWorkspace])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [messages.length, pendingHere])

  const selectedMessage = useMemo(() => {
    const answers = messages.filter((message) => message.role === "assistant" && !message.error)
    return (
      answers.find((message) => message.id === selectedMessageId) ??
      answers[answers.length - 1] ??
      null
    )
  }, [messages, selectedMessageId])

  const activeHighlight = selectedMessage?.id === selectedMessageId ? highlighted : null

  async function ask(question: string, base: Conversation | null) {
    const trimmed = question.trim()
    if (!trimmed || pending || codePointLength(trimmed) > CHAT_LIMITS.questionMax) return

    const now = new Date().toISOString()
    const userMessage: ChatMessage = { id: newId(), role: "user", content: trimmed, createdAt: now }
    const conversation: Conversation = base
      ? { ...base, updatedAt: now, messages: [...base.messages, userMessage] }
      : { id: newId(), title: titleFromQuestion(trimmed), createdAt: now, updatedAt: now, messages: [userMessage] }

    setConversations((current) => [conversation, ...current.filter((item) => item.id !== conversation.id)])
    setActiveId(conversation.id)
    setInput("")
    setPendingId(conversation.id)
    setHighlighted(null)
    setSelectedMessageId(null)
    void upsertConversation(conversation)
      .then(setConversations)
      .catch((error) => console.error("Could not save the conversation", error))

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
      const fieldMessage =
        error instanceof ApiRequestError ? Object.values(error.fields)[0] : undefined
      reply = {
        id: newId(),
        role: "assistant",
        content: fieldMessage ?? errorMessage(error, "Something went wrong while answering."),
        error: true,
        createdAt: new Date().toISOString()
      }
    } finally {
      setPendingId(null)
    }

    const withReply = (current: Conversation): Conversation => ({
      ...current,
      updatedAt: reply.createdAt,
      messages: [...current.messages, reply]
    })
    // Show the answer first; saving it is best effort.
    setConversations((current) =>
      current.map((item) => (item.id === conversation.id ? withReply(item) : item))
    )
    await updateConversation(conversation.id, withReply)
      .then(setConversations)
      .catch((error) => console.error("Could not save the answer", error))
    inputRef.current?.focus()
  }

  /** Re-asks the question behind a failed answer; only offered on the last message. */
  function retryLast() {
    if (!active) return
    const [question, failed] = active.messages.slice(-2)
    if (question?.role !== "user" || !failed?.error) return
    void ask(question.content, { ...active, messages: active.messages.slice(0, -2) })
  }

  async function deleteConversation(id: string) {
    try {
      const next = await removeConversation(id)
      setConversations(next)
      if (id === activeId) {
        setActiveId(next[0]?.id ?? null)
      }
    } catch (error) {
      console.error("Could not delete the conversation", error)
    }
  }

  function startNew() {
    setActiveId(null)
    setNavOpen(false)
    setInput("")
    inputRef.current?.focus()
  }

  return (
    <div className="chat-shell min-h-screen bg-background text-foreground">
      {navOpen ? (
        <div
          aria-hidden="true"
          className="fixed inset-0 z-20 bg-foreground/20 lg:hidden"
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
        onDelete={(id) => void deleteConversation(id)}
      />
      <main className="flex h-screen min-w-0 flex-col bg-card">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4 sm:px-5">
          <Button
            aria-label="Open navigation"
            className="size-8 lg:hidden"
            size="icon"
            variant="ghost"
            onClick={() => setNavOpen(true)}>
            <Menu className="size-4" />
          </Button>
          <h1 className="min-w-0 flex-1 truncate text-sm font-medium">
            {active?.title ?? "New conversation"}
          </h1>
          {active ? (
            <Button
              aria-label="Delete conversation"
              className="size-8"
              size="icon"
              variant="ghost"
              onClick={() => void deleteConversation(active.id)}>
              <Trash2 className="size-4" />
            </Button>
          ) : null}
        </header>

        <section className="scroll-thin min-h-0 flex-1 overflow-y-auto">
          <div className="mx-auto max-w-[720px] space-y-8 px-5 py-8">
            {messages.length === 0 && !pendingHere ? (
              <EmptyState
                workspace={workspace}
                disabled={pending}
                onAsk={(question) => void ask(question, null)}
              />
            ) : null}
            {messages.map((message) =>
              message.role === "user" ? (
                <UserMessage key={message.id} message={message} />
              ) : (
                <AssistantMessage
                  key={message.id}
                  message={message}
                  activeCitation={message.id === selectedMessage?.id ? activeHighlight : null}
                  onRetry={
                    message.id === messages[messages.length - 1]?.id && !pending
                      ? retryLast
                      : undefined
                  }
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
                    void updateConversation(active.id, (current) => ({
                      ...current,
                      messages: current.messages.map((item) =>
                        item.id === message.id
                          ? { ...item, feedback: item.feedback === feedback ? undefined : feedback }
                          : item
                      )
                    }))
                      .then(setConversations)
                      .catch((error) => console.error("Could not save feedback", error))
                  }
                />
              )
            )}
            {pendingHere ? <ThinkingMessage /> : null}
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
      <SourcePanel workspace={workspace} message={selectedMessage} highlighted={activeHighlight} />
    </div>
  )
}

export default ChatPage

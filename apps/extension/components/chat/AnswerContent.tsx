import { splitCitations, type ChatSource } from "@synthesize/shared"
import type { ReactNode } from "react"

type Block =
  | { type: "paragraph"; lines: string[] }
  | { type: "heading"; text: string }
  | { type: "ul" | "ol"; items: string[] }

const BULLET = /^\s*[-*•]\s+/
const NUMBERED = /^\s*\d+[.)]\s+/
const HEADING = /^\s*#{1,6}\s+/

/** Line-based parse of the small Markdown subset answers use. */
function parseBlocks(text: string): Block[] {
  const blocks: Block[] = []

  for (const rawLine of text.split("\n")) {
    const line = rawLine.trimEnd()
    const last = blocks[blocks.length - 1]

    if (!line.trim()) {
      blocks.push({ type: "paragraph", lines: [] }) // boundary; empty ones are dropped
      continue
    }

    if (HEADING.test(line)) {
      blocks.push({ type: "heading", text: line.replace(HEADING, "") })
    } else if (BULLET.test(line) || NUMBERED.test(line)) {
      const type = BULLET.test(line) ? "ul" : "ol"
      const item = line.replace(type === "ul" ? BULLET : NUMBERED, "")
      if (last?.type === type) {
        last.items.push(item)
      } else {
        blocks.push({ type, items: [item] })
      }
    } else if (last?.type === "paragraph" && last.lines.length) {
      last.lines.push(line.trim())
    } else {
      blocks.push({ type: "paragraph", lines: [line.trim()] })
    }
  }

  return blocks.filter((block) => block.type !== "paragraph" || block.lines.length)
}

function Inline({
  text,
  sources,
  onCite
}: {
  text: string
  sources: ChatSource[]
  onCite: (index: number) => void
}) {
  const nodes: ReactNode[] = []

  splitCitations(text).forEach((segment, segmentIndex) => {
    if (segment.type === "citation") {
      const source = sources.find((item) => item.index === segment.index)
      nodes.push(
        source ? (
          <button
            key={`c${segmentIndex}`}
            type="button"
            title={source.title}
            aria-label={`Source ${segment.index}: ${source.title}`}
            onClick={() => onCite(segment.index)}
            className="mx-0.5 inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-emerald-100 px-1.5 align-text-top text-[10px] font-bold text-emerald-800 transition-colors hover:bg-emerald-200">
            {segment.index}
          </button>
        ) : (
          `[${segment.index}]`
        )
      )
      return
    }

    segment.text.split(/(\*\*[^*]+\*\*)/g).forEach((part, partIndex) => {
      const bold = /^\*\*([^*]+)\*\*$/.exec(part)
      nodes.push(
        bold ? <strong key={`b${segmentIndex}-${partIndex}`}>{bold[1]}</strong> : part
      )
    })
  })

  return <>{nodes}</>
}

export function AnswerContent({
  content,
  sources,
  onCite
}: {
  content: string
  sources: ChatSource[]
  onCite: (index: number) => void
}) {
  return (
    <div className="chat-prose space-y-4 text-[14px] leading-7 text-slate-700">
      {parseBlocks(content).map((block, index) => {
        if (block.type === "heading") {
          return (
            <p key={index} className="font-semibold text-slate-950">
              <Inline text={block.text} sources={sources} onCite={onCite} />
            </p>
          )
        }
        if (block.type === "paragraph") {
          return (
            <p key={index}>
              <Inline text={block.lines.join(" ")} sources={sources} onCite={onCite} />
            </p>
          )
        }
        const List = block.type
        return (
          <List key={index} className={block.type === "ul" ? "list-disc space-y-2 pl-5" : "space-y-3"}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex}>
                <Inline text={item} sources={sources} onCite={onCite} />
              </li>
            ))}
          </List>
        )
      })}
    </div>
  )
}

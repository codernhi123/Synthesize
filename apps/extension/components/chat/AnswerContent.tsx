import { splitCitations, type ChatSource } from "@synthesize/shared"
import type { ReactNode } from "react"

import { cn } from "@/lib/utils"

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

type CiteProps = {
  sources: ChatSource[]
  activeCitation: number | null
  onCite: (index: number) => void
}

function Inline({ text, sources, activeCitation, onCite }: CiteProps & { text: string }) {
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
            aria-pressed={activeCitation === segment.index}
            onClick={() => onCite(segment.index)}
            className={cn(
              "mx-0.5 inline-grid h-[18px] min-w-[18px] -translate-y-px place-items-center rounded px-1 align-middle text-[11px] font-semibold tabular-nums leading-none transition-colors",
              activeCitation === segment.index
                ? "bg-primary text-primary-foreground"
                : "bg-accent text-accent-foreground hover:bg-primary hover:text-primary-foreground"
            )}>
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
  activeCitation,
  onCite
}: CiteProps & { content: string }) {
  const cite = { sources, activeCitation, onCite }

  return (
    <div className="answer-prose space-y-3.5 text-[15px] leading-7 text-foreground/90">
      {parseBlocks(content).map((block, index) => {
        if (block.type === "heading") {
          return (
            <p key={index} className="m-0 font-semibold text-foreground">
              <Inline text={block.text} {...cite} />
            </p>
          )
        }
        if (block.type === "paragraph") {
          return (
            <p key={index} className="m-0">
              <Inline text={block.lines.join(" ")} {...cite} />
            </p>
          )
        }
        const List = block.type
        return (
          <List
            key={index}
            className={cn(
              "m-0 space-y-1.5",
              block.type === "ul" && "list-disc pl-5 marker:text-muted-foreground"
            )}>
            {block.items.map((item, itemIndex) => (
              <li key={itemIndex} className="pl-0.5">
                <Inline text={item} {...cite} />
              </li>
            ))}
          </List>
        )
      })}
    </div>
  )
}

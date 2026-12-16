import { cn } from "@/lib/utils"

/** Two overlapping sources: the Synthesize mark. Inherits color from text. */
export function LogoMark({ className }: { className?: string }) {
  return (
    <span
      className={cn(
        "grid size-7 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground",
        className
      )}>
      <svg aria-hidden="true" viewBox="0 0 24 24" className="size-[62%]" fill="none">
        <circle cx="9" cy="12" r="5.25" stroke="currentColor" strokeWidth="2" />
        <circle cx="15" cy="12" r="5.25" stroke="currentColor" strokeWidth="2" />
      </svg>
    </span>
  )
}

export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center gap-2", className)}>
      <LogoMark />
      <span className="text-[15px] font-semibold tracking-[-0.01em] text-foreground">
        Synthesize
      </span>
    </span>
  )
}

/** Small keyboard hint, e.g. <Kbd>⌘⇧Y</Kbd>. */
export function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="rounded border bg-muted px-1.5 py-0.5 font-sans text-[11px] font-medium text-muted-foreground">
      {children}
    </kbd>
  )
}

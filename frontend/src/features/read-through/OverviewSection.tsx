import { useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'

// Which sections were opened or closed by hand, until the app closes, and whether
// they asked to be open then: one that comes to need a look opens again.
const chosen = new Map<string, { open: boolean; asked: boolean }>()

interface OverviewSectionProps {
  title: string
  // What it holds in a few words, beside the title, so a closed section still says it.
  summary?: ReactNode
  // Said while the file list holds only what changed since the last read, which the
  // section doesn't follow.
  whole?: boolean
  // Open until it's opened or closed by hand. Sections that need a look open themselves.
  open: boolean
  // Nothing to open: the title and summary are all there is.
  children?: ReactNode
}

function OverviewSection({ title, summary, whole, open, children }: OverviewSectionProps) {
  const [, rerender] = useState(0)
  const choice = chosen.get(title)
  const isOpen = choice?.asked === open ? choice.open : open
  const head = (
    <>
      {children && <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" />}
      <h3 className="read-through-section-title">{title}</h3>
      {summary && <span className="read-through-section-summary">{summary}</span>}
      {whole && <span className="read-through-scope">Whole change</span>}
    </>
  )
  return (
    <section className="read-through-section" aria-label={title}>
      {children ? (
        <details
          open={isOpen}
          onToggle={(e) => {
            if (e.currentTarget.open === isOpen) return
            chosen.set(title, { open: e.currentTarget.open, asked: open })
            rerender((n) => n + 1)
          }}
        >
          <summary className="read-through-section-head">{head}</summary>
          <div className="read-through-section-body">{children}</div>
        </details>
      ) : (
        <div className="read-through-section-head">{head}</div>
      )}
    </section>
  )
}

export default OverviewSection

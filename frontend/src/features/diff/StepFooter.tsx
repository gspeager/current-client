import { ChevronDown, ChevronUp } from 'lucide-react'
import './StepFooter.scss'

interface StepFooterProps {
  // What's stepped through, as "block".
  what: string
  current: number
  total: number
  onStep: (step: number) => void
  note?: string
}

function StepFooter({ what, current, total, onStep, note }: StepFooterProps) {
  return (
    <div className="step-footer">
      <span>
        {what[0].toUpperCase() + what.slice(1)} {current + 1} of {total}
      </span>
      <button
        type="button"
        onClick={() => onStep(-1)}
        disabled={current === 0}
        aria-label={`Previous ${what}`}
        title={`Previous ${what}`}
      >
        <ChevronUp size={14} strokeWidth={1.75} />
      </button>
      <button
        type="button"
        onClick={() => onStep(1)}
        disabled={current >= total - 1}
        aria-label={`Next ${what}`}
        title={`Next ${what}`}
      >
        <ChevronDown size={14} strokeWidth={1.75} />
      </button>
      {note && <span className="step-footer-note">{note}</span>}
    </div>
  )
}

export default StepFooter

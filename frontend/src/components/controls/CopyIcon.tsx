import { Check, Copy } from 'lucide-react'
import './CopyIcon.scss'

interface CopyIconProps {
  copied: boolean
  strokeWidth?: number
}

// For a copy button without words: a check mark for a moment after it worked.
function CopyIcon({ copied, strokeWidth = 1.5 }: CopyIconProps) {
  return copied ? (
    <Check size={14} strokeWidth={1.75} className="copy-icon-copied" />
  ) : (
    <Copy size={14} strokeWidth={strokeWidth} />
  )
}

export default CopyIcon

import clsx from 'clsx'
import { ChevronRight } from 'lucide-react'
import './Chevron.scss'

interface ChevronProps {
  open: boolean
  size?: number
  strokeWidth?: number
  className?: string
}

function Chevron({ open, size = 14, strokeWidth = 1.5, className }: ChevronProps) {
  return (
    <ChevronRight
      size={size}
      strokeWidth={strokeWidth}
      className={clsx('chevron', open && 'chevron-open', className)}
    />
  )
}

export default Chevron

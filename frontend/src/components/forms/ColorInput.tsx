import { useRef, useState, type ReactNode } from 'react'
import { Palette } from 'lucide-react'
import { personColors } from '../../lib/personColor'
import './ColorInput.scss'

interface ColorInputProps {
  color: string
  onChange: (color: string) => void
  ariaLabel: string
  title?: string
  children?: ReactNode
}

function ColorInput({ color, onChange, ariaLabel, title, children }: ColorInputProps) {
  // The picker reports every color it's dragged across: only the one it rests on counts.
  const [picked, setPicked] = useState<string | null>(null)
  const timer = useRef(0)
  const pick = (next: string) => {
    setPicked(next)
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      setPicked(null)
      onChange(next)
    }, 200)
  }
  const shown = picked ?? color

  return (
    <label className="color-input" title={title}>
      <Palette size={14} strokeWidth={1.75} />
      <span className="color-input-swatch" style={{ background: personColors(shown).fill }} />
      {children}
      <input type="color" aria-label={ariaLabel} value={shown} onChange={(e) => pick(e.target.value)} />
    </label>
  )
}

export default ColorInput

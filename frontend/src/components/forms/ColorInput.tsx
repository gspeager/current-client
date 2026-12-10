import type { ReactNode } from 'react'
import { Palette } from 'lucide-react'
import './ColorInput.scss'

interface ColorInputProps {
  color: string
  onChange: (color: string) => void
  ariaLabel: string
  title?: string
  children?: ReactNode
}

function ColorInput({ color, onChange, ariaLabel, title, children }: ColorInputProps) {
  return (
    <label className="color-input" title={title}>
      <Palette size={14} strokeWidth={1.75} />
      <span className="color-input-swatch" style={{ background: color }} />
      {children}
      <input type="color" aria-label={ariaLabel} value={color} onChange={(e) => onChange(e.target.value)} />
    </label>
  )
}

export default ColorInput

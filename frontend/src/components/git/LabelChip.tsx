import type { CSSProperties } from 'react'
import './LabelChip.scss'

const TINTS = ['--person-3', '--person-5', '--person-6', '--person-4', '--person-2']

const tintFor = (label: string) => {
  let hash = 0
  for (const char of label) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return `var(${TINTS[hash % TINTS.length]})`
}

// A host label, tinted the same way each time from its name.
function LabelChip({ label }: { label: string }) {
  return (
    <span className="label-chip" style={{ '--tint': tintFor(label) } as CSSProperties}>
      {label}
    </span>
  )
}

export default LabelChip

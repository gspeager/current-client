import './StatusBadge.scss'

const WARNING = { color: 'var(--warning)', background: 'var(--warning-soft)' }
const DANGER = { color: 'var(--danger)', background: 'var(--danger-soft)' }
const NEUTRAL = { color: 'var(--ink-muted)', background: 'var(--surface-sunken)' }

const COLORS_BY_STATUS: Record<string, typeof WARNING> = {
  A: { color: 'var(--success)', background: 'var(--success-soft)' },
  D: DANGER,
  U: DANGER,
  R: { color: 'var(--accent-text)', background: 'var(--accent-soft)' },
  '?': NEUTRAL,
  '!': NEUTRAL,
}

const LABEL_BY_STATUS: Record<string, string> = {
  A: 'Added',
  M: 'Modified',
  D: 'Deleted',
  R: 'Renamed',
  C: 'Copied',
  U: 'Conflicted',
  '?': 'Untracked',
  '!': 'Ignored',
}

// Renames and copies arrive with a similarity score ("R100"); only the letter matters here.
function StatusBadge({ status }: { status: string }) {
  const letter = status.charAt(0)
  return (
    <span className="status-badge" title={LABEL_BY_STATUS[letter]} style={COLORS_BY_STATUS[letter] ?? WARNING}>
      {letter}
    </span>
  )
}

export default StatusBadge

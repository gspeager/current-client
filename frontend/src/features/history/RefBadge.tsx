import type { CSSProperties, MouseEvent } from 'react'
import { Cloud, Tag } from 'lucide-react'
import type { BranchChange, RefInfo } from '@current-client-bindings/app'
import ChangeMarker from '../../components/git/ChangeMarker'
import './RefBadge.scss'

// Up to here a name shows whole; longer ones give up the room.
const SHORT_NAME = 8

interface RefBadgeProps {
  refInfo: RefInfo
  color: string
  current?: boolean
  onClick?: (sha: string) => void
  active?: boolean
  change?: BranchChange
  upstream?: RefInfo
}

// With `upstream`, the pill stands for the branch and its remote-tracking
// branch together, marked with a cloud and both named on hover.
function RefBadge({ refInfo, color, current, onClick, active, change, upstream }: RefBadgeProps) {
  const classes = ['ref-badge']
  const isBranch = refInfo.kind === 'branch' || refInfo.kind === 'remote'
  if (isBranch) classes.push('ref-badge-pill')
  if (refInfo.kind === 'remote') classes.push('ref-badge-remote')
  if (current) classes.push('ref-badge-current')
  if (onClick) classes.push('ref-badge-clickable')
  if (active) classes.push('ref-badge-active')
  if (refInfo.name.length <= SHORT_NAME) classes.push('ref-badge-short')
  const handleClick = onClick
    ? (e: MouseEvent) => {
        e.stopPropagation()
        onClick(refInfo.sha)
      }
    : undefined
  const names = upstream ? `${refInfo.name} · ${upstream.name}` : refInfo.name
  const badge = (
    <span
      className={classes.join(' ')}
      onClick={handleClick}
      title={onClick ? `${names}\nHighlight ${refInfo.name}'s history in the graph` : names}
      style={{ '--lane': color } as CSSProperties}
    >
      {isBranch && <span className="ref-badge-dot" />}
      {refInfo.kind === 'tag' && <Tag size={11} strokeWidth={2} className="ref-badge-tag-icon" aria-hidden="true" />}
      <span className="ref-badge-name">{refInfo.name}</span>
      {upstream && <Cloud size={10} strokeWidth={2} className="ref-badge-upstream" aria-label={upstream.name} />}
    </span>
  )
  if (!change) return badge
  return (
    <span className="ref-badge-with-change">
      {badge}
      <ChangeMarker change={change} />
    </span>
  )
}

export default RefBadge

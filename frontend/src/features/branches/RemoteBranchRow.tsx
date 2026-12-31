import type { KeyboardEvent, MouseEvent } from 'react'
import { Cloud } from 'lucide-react'
import type { OverlapInfo } from '@current-client-bindings/app'
import { rowKeyDown } from '../../components/controls/ContextMenu'
import CheckingOut from './CheckingOut'
import ConflictsBadge from './ConflictsBadge'
import './BranchRow.scss'
import './RemoteBranchRow.scss'

interface RemoteBranchRowProps {
  name: string
  // Why a checkout can't happen now, such as an operation in progress.
  blocked: string | null
  incoming: boolean
  local: boolean
  overlap?: OverlapInfo
  checkingOut: boolean
  onCheckout: () => void
  onMenu: (e: MouseEvent | KeyboardEvent) => void
}

function RemoteBranchRow({
  name,
  blocked,
  incoming,
  local,
  overlap,
  checkingOut,
  onCheckout,
  onMenu,
}: RemoteBranchRowProps) {
  const checkout = () => !blocked && onCheckout()
  return (
    <li
      className={blocked ? 'branch-row branch-row-remote branch-row-blocked' : 'branch-row branch-row-remote'}
      onDoubleClick={checkout}
      onContextMenu={onMenu}
      role="row"
      tabIndex={0}
      aria-disabled={blocked ? true : undefined}
      title={blocked ?? 'Double-click to check out'}
      onKeyDown={rowKeyDown(checkout, onMenu)}
    >
      <span role="gridcell" className="branch-row-cell">
        <Cloud size={14} strokeWidth={1.5} className="branch-row-remote-icon" />
        <span className="branch-row-remote-name">{name}</span>
        {incoming && <span className="branch-row-mode branch-row-mode-incoming">incoming</span>}
        <ConflictsBadge overlap={overlap} />
        {(checkingOut || !local) && (
          <span className="branch-row-meta">{checkingOut ? <CheckingOut /> : 'not local'}</span>
        )}
      </span>
    </li>
  )
}

export default RemoteBranchRow

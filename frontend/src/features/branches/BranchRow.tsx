import clsx from 'clsx'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Ellipsis, FolderGit2 } from 'lucide-react'
import type {
  BranchChange,
  BranchInfo,
  CIMark as CIMarkInfo,
  ConflictStateInfo,
  OverlapInfo,
} from '@current-client-bindings/app'
import type { Links } from '@current-client-bindings/core/hostlink'
import { rowKeyDown } from '../../components/controls/ContextMenu'
import BranchPill from '../../components/git/BranchPill'
import ChangeMarker from '../../components/git/ChangeMarker'
import { ciLabel } from '../../components/git/CIIcon'
import KeptLocalMark from '../../components/git/KeptLocalMark'
import CIMark from '../host-changes/CIMark'
import { NoteMark } from '../notes/notes'
import { operationBadge } from '../../lib/conflictWords'
import { KEPT_LOCAL } from '../../lib/keepLocal'
import { relativeTime } from '../../lib/relativeTime'
import type { ReferenceCards } from '../../lib/useReferenceCards'
import CheckingOut from './CheckingOut'
import ConflictsBadge from './ConflictsBadge'
import './BranchRow.scss'

interface BranchRowProps {
  repoPath: string
  branch: BranchInfo
  color: string
  dirty: boolean
  // Why a checkout can't happen now, such as an operation in progress.
  blocked: string | null
  conflict: ConflictStateInfo | null
  hostLinks: Links | null
  referenceCards: ReferenceCards
  change: BranchChange | undefined
  ciMark: CIMarkInfo | undefined
  // The environments the tip is deployed to.
  reached: string[]
  overlap?: OverlapInfo
  checkingOut: boolean
  onCheckout: () => void
  // Selects the tip in History, while that is the view.
  onShowTip?: () => void
  onOpenWorktree: () => void
  onMenu: (e: MouseEvent | KeyboardEvent) => void
}

function BranchRow({
  repoPath,
  branch: b,
  color,
  dirty,
  blocked,
  conflict,
  hostLinks,
  referenceCards,
  change,
  ciMark,
  reached,
  overlap,
  checkingOut,
  onCheckout,
  onShowTip,
  onOpenWorktree,
  onMenu,
}: BranchRowProps) {
  // Git won't check out or delete a branch that another worktree has checked out.
  const elsewhere = !b.current && !!b.worktreePath
  const isBlocked = !!blocked && !b.current && !elsewhere
  const activate = () => {
    if (elsewhere) onOpenWorktree()
    else if (!b.current && !blocked) onCheckout()
  }
  // What the row has no room for: where the tip is deployed, beside CI and age.
  const facts = [
    b.name,
    ciMark?.status && ciLabel(ciMark.status),
    reached.length > 0 && `on ${reached.join(', ')}`,
    b.lastCommitDate && relativeTime(new Date(b.lastCommitDate)),
  ]
    .filter(Boolean)
    .join(' · ')
  const summary = b.keptLocal ? `${facts}\n${KEPT_LOCAL}` : facts
  const incoming = !!conflict && b.name === conflict.theirs
  const spoken = [
    b.name,
    b.current && dirty && 'uncommitted changes',
    incoming && 'incoming',
    b.ahead > 0 && `${b.ahead} ahead`,
    b.behind > 0 && `${b.behind} behind`,
    change && `${change.prefix}${change.number}`,
    elsewhere && 'checked out in another worktree',
    b.keptLocal && 'pushing blocked',
  ]
    .filter(Boolean)
    .join(', ')
  return (
    <li
      className={clsx('branch-row', b.current && 'branch-row-current', isBlocked && 'branch-row-blocked')}
      onClick={(e) => e.detail === 1 && !(e.target as Element).closest('button, a') && onShowTip?.()}
      onDoubleClick={activate}
      onContextMenu={onMenu}
      role="row"
      aria-label={spoken}
      tabIndex={0}
      aria-current={b.current || undefined}
      aria-disabled={isBlocked ? true : undefined}
      title={
        isBlocked
          ? blocked
          : b.current
            ? summary + (onShowTip ? '\nClick to find it in the graph' : '')
            : `${summary}\n${onShowTip ? 'Click to find it in the graph, double-click' : 'Double-click'} to ${elsewhere ? 'open its worktree' : 'check out'}`
      }
      onKeyDown={rowKeyDown(activate, onMenu)}
    >
      <span role="gridcell" className="branch-row-cell">
        <BranchPill
          bare
          name={b.name}
          color={color}
          current={b.current}
          dirty={dirty}
          hostLinks={hostLinks}
          referenceCards={referenceCards}
        />
        {b.keptLocal && <KeptLocalMark />}
        <NoteMark kind="branch" target={b.name} />
        {conflict && b.current && <span className="branch-row-mode">{operationBadge(conflict.operation)}</span>}
        {incoming && !b.current && <span className="branch-row-mode branch-row-mode-incoming">incoming</span>}
        {!b.current && <ChangeMarker change={change} />}
        {!change && ciMark?.status !== 'success' && <CIMark repoPath={repoPath} mark={ciMark} />}
        {!incoming && <ConflictsBadge overlap={overlap} />}
        {elsewhere && (
          <span
            className="branch-row-worktree"
            title={`Checked out in the worktree at ${b.worktreePath}\nRemove the worktree to delete the branch`}
          >
            <FolderGit2 size={14} strokeWidth={1.75} aria-hidden="true" />
            <span className="visually-hidden">worktree</span>
          </span>
        )}
        <span className="branch-row-meta">
          {checkingOut ? (
            <CheckingOut />
          ) : (
            <>
              {b.ahead > 0 && <span className="branch-row-ahead">↑{b.ahead}</span>}
              {b.behind > 0 && <span className="branch-row-behind">↓{b.behind}</span>}
              {b.lastCommitDate && <span className="branch-row-time">{relativeTime(new Date(b.lastCommitDate))}</span>}
            </>
          )}
        </span>
      </span>
      <span role="gridcell" className="branch-row-actions">
        <button type="button" onClick={onMenu} aria-label={`More actions for ${b.name}`} title="More actions">
          <Ellipsis size={16} strokeWidth={1.75} />
        </button>
      </span>
    </li>
  )
}

export default BranchRow

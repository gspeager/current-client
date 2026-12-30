import clsx from 'clsx'
import type { KeyboardEvent, MouseEvent } from 'react'
import { Ellipsis, FolderGit2, FolderOpen, Pencil, X } from 'lucide-react'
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
  onOpenWorktree: () => void
  onMenu: (e: MouseEvent | KeyboardEvent) => void
  onRename: () => void
  onDelete: () => void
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
  onOpenWorktree,
  onMenu,
  onRename,
  onDelete,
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
  return (
    <li
      className={clsx('branch-row', b.current && 'branch-row-current', isBlocked && 'branch-row-blocked')}
      onDoubleClick={activate}
      onContextMenu={onMenu}
      role="button"
      tabIndex={0}
      aria-current={b.current || undefined}
      aria-disabled={isBlocked ? true : undefined}
      title={
        isBlocked
          ? blocked
          : b.current
            ? summary
            : `${summary}\nDouble-click to ${elsewhere ? 'open its worktree' : 'check out'}`
      }
      onKeyDown={rowKeyDown(activate, onMenu)}
    >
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
      <span className="branch-row-actions">
        <button type="button" onClick={onMenu} aria-label={`More actions for ${b.name}`} title="More actions">
          <Ellipsis size={16} strokeWidth={1.75} />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            onRename()
          }}
          aria-label={`Rename ${b.name}`}
          title="Rename"
        >
          <Pencil size={16} strokeWidth={1.75} />
        </button>
        {elsewhere && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onOpenWorktree()
            }}
            aria-label={`Open worktree for ${b.name}`}
            title="Open worktree"
          >
            <FolderOpen size={16} strokeWidth={1.75} />
          </button>
        )}
        {!b.current && !elsewhere && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onDelete()
            }}
            aria-label={`Delete ${b.name}`}
            title="Delete"
          >
            <X size={16} strokeWidth={1.75} />
          </button>
        )}
      </span>
    </li>
  )
}

export default BranchRow

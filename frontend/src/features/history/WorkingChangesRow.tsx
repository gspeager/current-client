import type { CSSProperties } from 'react'
import clsx from 'clsx'
import type { CurrentUserInfo, GraphNode } from '@current-client-bindings/app'
import { plural } from '../../lib/plural'
import IdentityBadge from '../../components/git/IdentityBadge'
import CommitGraph from './CommitGraph'
import type { RowLaneColors } from './laneOwners'
import './WorkingChangesRow.scss'

interface WorkingChangesRowProps {
  node: GraphNode
  colors?: RowLaneColors
  laneCount: number
  rowHeight: number
  changedFiles: number
  // Another worktree than the one that's open: its branch or folder.
  worktree?: { name: string; path: string }
  // Who the next commit will be by, from Git's user.name and user.email.
  user?: CurrentUserInfo | null
  // Whether the commit rows have the size column, to stay in line with them.
  sized?: boolean
  style: CSSProperties
  onOpen: () => void
}

// Uncommitted work above the commit it's on, where the next commit will go.
// Shares the commit row's grid so the graph stays aligned.
function WorkingChangesRow({
  node,
  colors,
  laneCount,
  rowHeight,
  changedFiles,
  worktree,
  user,
  sized,
  style,
  onOpen,
}: WorkingChangesRowProps) {
  const files = plural(changedFiles, 'uncommitted file')
  return (
    <div
      className={clsx('commit-row', 'commit-row-working', sized && 'commit-row-sized')}
      role="row"
      aria-label={worktree ? `${worktree.name}, ${files}` : files}
      tabIndex={0}
      title={worktree ? `Open Changes in ${worktree.path}` : 'Open Changes'}
      style={style}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onOpen()
        }
      }}
    >
      <div className="commit-row-graph">
        <CommitGraph node={node} laneCount={laneCount} rowHeight={rowHeight} colors={colors} dashed />
      </div>
      <div className="commit-row-commit">
        {worktree && <span className="commit-row-working-name">{worktree.name}</span>}
        <span className="commit-row-working-label">{files}</span>
      </div>
      {user?.name && (
        <div className="commit-row-author">
          <IdentityBadge identity={user} name={user.name} email={user.email} size={20} muted />
          <span className="commit-row-author-name">{user.name}</span>
        </div>
      )}
    </div>
  )
}

export default WorkingChangesRow

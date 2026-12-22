import type { CSSProperties } from 'react'
import clsx from 'clsx'
import type { CurrentUserInfo, GraphNode } from '@current-client-bindings/app'
import { plural } from '../../lib/plural'
import IdentityBadge from '../../components/git/IdentityBadge'
import CommitGraph from './CommitGraph'
import './WorkingChangesRow.scss'

interface WorkingChangesRowProps {
  node: GraphNode
  laneCount: number
  rowHeight: number
  changedFiles: number
  // Who the next commit will be by, from Git's user.name and user.email.
  user?: CurrentUserInfo | null
  // Whether the commit rows have the size column, to stay in line with them.
  sized?: boolean
  style: CSSProperties
  onOpen: () => void
}

// Uncommitted work above HEAD, where the next commit will go. Shares the
// commit row's grid so the graph stays aligned.
function WorkingChangesRow({
  node,
  laneCount,
  rowHeight,
  changedFiles,
  user,
  sized,
  style,
  onOpen,
}: WorkingChangesRowProps) {
  return (
    <div
      className={clsx('commit-row', 'commit-row-working', sized && 'commit-row-sized')}
      role="row"
      aria-label={plural(changedFiles, 'uncommitted file')}
      tabIndex={0}
      title="Open Changes"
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
        <CommitGraph node={node} laneCount={laneCount} rowHeight={rowHeight} dashed />
      </div>
      <div className="commit-row-commit">
        <span className="commit-row-working-label">{plural(changedFiles, 'uncommitted file')}</span>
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

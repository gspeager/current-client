import { Fragment } from 'react'
import type { GraphNode, RefInfo } from '@current-client-bindings/app'
import type { PushCommit, PushPreview } from '@current-client-bindings/core/git'
import CommitGraph from '../history/CommitGraph'
import RefBadge from '../history/RefBadge'
import { assignLaneColors } from '../history/laneOwners'
import { useLaneColors } from '../../lib/laneColor'
import './PushGraph.scss'

// Matches --h-row-table, so each row's lanes meet the next row's.
const ROW_HEIGHT = 28

interface Row {
  commit: PushCommit
  side: 'send' | 'drop' | 'base'
  marks: string[]
}

interface PushGraphProps {
  preview: PushPreview
  // One node per row: the commits, the dropped commits, then the base.
  graph: GraphNode[]
  secretCommits: Set<string>
  destination: string
}

function PushGraph({ preview: p, graph, secretCommits, destination }: PushGraphProps) {
  const { laneColor, branchColor } = useLaneColors()
  const head = p.branch ? p.head : ''
  const rows: Row[] = [
    ...p.commits.map((commit): Row => ({
      commit,
      side: 'send',
      marks: secretCommits.has(commit.sha) ? ['Secret'] : [],
    })),
    ...p.dropped.map((d): Row => ({
      commit: d.commit,
      side: 'drop',
      marks: [
        d.commit.parents.length > 1 ? 'Merge' : d.replaced ? 'Replaced' : 'No match',
        ...(d.others ? ['Other author'] : []),
      ],
    })),
    ...p.base.map((commit): Row => ({
      commit,
      side: 'base',
      marks: commit.sha === p.remoteTip ? [] : ['On remote'],
    })),
  ]
  const refsFor = (sha: string): RefInfo[] => [
    ...(sha === head ? [{ kind: 'branch', name: p.branch, sha }] : []),
    ...(sha === p.remoteTip ? [{ kind: 'remote', name: destination, sha }] : []),
  ]
  // What leaves the remote isn't HEAD's, so it takes the branch's own color, not the accent.
  const colorFor = (name: string, isCurrent: boolean) =>
    name === destination ? branchColor(p.remoteBranch, false) : branchColor(name, isCurrent)
  const nodes = graph.length === rows.length ? graph : []
  const colors = assignLaneColors(
    nodes,
    (sha) => refsFor(sha).map((ref) => ({ ...ref, kind: 'branch' })),
    p.branch,
    colorFor,
    laneColor,
  )
  const laneCount = Math.max(1, ...nodes.flatMap((n) => [n.lane, ...n.parentLanes, ...n.passThrough].map((l) => l + 1)))
  const unsent = p.commitCount - p.commits.length
  return (
    <ul className="push-preview-list push-graph">
      {rows.map(({ commit, side, marks }, i) => (
        <Fragment key={`${side}-${commit.sha}`}>
          <li className={`push-graph-row push-graph-${side}`}>
            {nodes[i] && (
              <CommitGraph
                node={nodes[i]}
                laneCount={laneCount}
                rowHeight={ROW_HEIGHT}
                colors={colors[i]}
                dashed={side === 'drop'}
                head={commit.sha === head}
              />
            )}
            <span className="push-preview-sha">{commit.sha.slice(0, 7)}</span>
            <span className="push-preview-subject" title={commit.subject}>
              {commit.subject}
            </span>
            {refsFor(commit.sha).map((ref) => (
              <RefBadge key={ref.kind} refInfo={ref} color={colors[i]?.node ?? laneColor(0)} />
            ))}
            {marks.map((m) => (
              <span key={m} className="push-preview-kind">
                {m}
              </span>
            ))}
            <span
              className={commit.otherEmail ? 'push-preview-email push-graph-other-email' : 'push-preview-email'}
              title={commit.otherEmail ? 'Not the email expected for this remote' : commit.authorName}
            >
              {commit.otherEmail || commit.authorEmail}
            </span>
          </li>
          {/* The sent lanes end here, so no lane crosses the note. */}
          {unsent > 0 && i === p.commits.length - 1 && <li className="push-preview-more">{unsent} more to send</li>}
        </Fragment>
      ))}
    </ul>
  )
}

export default PushGraph

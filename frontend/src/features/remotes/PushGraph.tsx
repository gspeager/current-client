import type { GraphNode } from '@current-client-bindings/app'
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
    ...p.base.map((commit): Row => ({ commit, side: 'base', marks: [] })),
  ]
  const tip = p.branch ? p.commits[0]?.sha : undefined
  const refsFor = (sha: string) => [
    ...(sha === tip ? [{ kind: 'branch', name: p.branch, sha }] : []),
    ...(sha === p.remoteTip ? [{ kind: 'remote', name: destination, sha }] : []),
  ]
  const nodes = graph.length === rows.length ? graph : []
  const colors = assignLaneColors(nodes, refsFor, p.branch, branchColor, laneColor)
  const laneCount = Math.max(1, ...nodes.flatMap((n) => [n.lane, ...n.parentLanes, ...n.passThrough].map((l) => l + 1)))
  return (
    <ul className="push-preview-list push-graph">
      {rows.map((row, i) => (
        <li key={`${row.side}-${row.commit.sha}`} className={`push-graph-row push-graph-${row.side}`}>
          {nodes[i] && (
            <CommitGraph
              node={nodes[i]}
              laneCount={laneCount}
              rowHeight={ROW_HEIGHT}
              colors={colors[i]}
              dashed={row.side === 'drop'}
              head={row.commit.sha === tip}
            />
          )}
          <span className="push-preview-sha">{row.commit.sha.slice(0, 7)}</span>
          <span className="push-preview-subject" title={row.commit.subject}>
            {row.commit.subject}
          </span>
          {refsFor(row.commit.sha).map((ref) => (
            <RefBadge key={ref.kind} refInfo={ref} color={colors[i]?.node ?? laneColor(0)} />
          ))}
          {row.marks.map((m) => (
            <span key={m} className="push-preview-kind">
              {m}
            </span>
          ))}
          <span
            className={row.commit.otherEmail ? 'push-preview-email push-graph-other-email' : 'push-preview-email'}
            title={
              row.commit.otherEmail
                ? `${row.commit.authorName}: not the email expected for this remote`
                : row.commit.authorName
            }
          >
            {row.commit.authorEmail}
          </span>
        </li>
      ))}
    </ul>
  )
}

export default PushGraph

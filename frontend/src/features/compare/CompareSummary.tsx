import clsx from 'clsx'
import { useMemo, type ReactNode } from 'react'
import { TriangleAlert } from 'lucide-react'
import {
  ReadThroughInfo,
  ReadThroughService,
  TaskService,
  WorktreeService,
  type BoardInfo,
  type ReadThroughStanding,
} from '@current-client-bindings/app'
import { plural } from '../../lib/plural'
import { RISK_RULES } from '../../lib/riskRules'
import { useAsyncData } from '../../lib/useAsyncData'
import { STATE_LABEL } from '../tasks/taskResult'
import type { CompareScope, CompareTabView } from './CompareView'

interface CompareSummaryProps {
  info: ReadThroughInfo
  scope: CompareScope
  standing: ReadThroughStanding | null
  // Files not committed yet, for a checked-out branch seen whole.
  uncommitted: number
  onView: (view: CompareTabView) => void
  onUncommitted: () => void
}

// Where the change stands, a tile for each thing worth knowing, each opening the
// view that shows it.
function CompareSummary({ info, scope, standing, uncommitted, onView, onUncommitted }: CompareSummaryProps) {
  // Read again only when what's compared changes, not on every reload of the same change.
  const at = `${info.key}:${info.target}:${info.base}:${info.head}:${info.files.map((f) => f.newBlob).join()}`
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new info counts only when at changes
  const whole = useMemo(() => info, [at])
  const range = useMemo(() => new ReadThroughInfo({ ...whole, files: [] }), [whole])
  const keep = { keepData: true }
  // Against its own last commit, merging and rework mean nothing.
  const merging = scope !== 'uncommitted'
  const { data: findings } = useAsyncData(() => (range.base ? ReadThroughService.Findings(range) : null), [range], keep)
  const { data: conflicts } = useAsyncData(
    () => (range.base && merging ? ReadThroughService.Conflicts(range) : null),
    [range, merging],
    keep,
  )
  const { data: rework } = useAsyncData(
    () => (range.base && merging ? ReadThroughService.Rework(range) : null),
    [range, merging],
    keep,
  )
  const { data: shape } = useAsyncData(
    () => (range.base ? ReadThroughService.Structure(whole) : null),
    [range, whole],
    keep,
  )
  const { data: tasks } = useAsyncData(
    () =>
      range.checkedOut
        ? Promise.all([TaskService.List(range.path), TaskService.Results(range.path)]).then(([list, results]) => ({
            list,
            results,
          }))
        : null,
    [range],
    keep,
  )
  const { data: board } = useAsyncData(() => WorktreeService.Board(range.path).catch(() => null), [range], keep)

  const listed = info.files.filter((f) => !f.gone)
  const read = listed.filter((f) => f.read).length
  const again = info.files.filter((f) => f.again).length
  const added = listed.reduce((sum, f) => sum + f.added, 0)
  const removed = listed.reduce((sum, f) => sum + f.removed, 0)
  const secrets = findings?.findings.filter((f) => f.rule === 'secret').length ?? 0
  const counts = findings ? ruleCounts(findings.findings, findings.leftOut) : []
  const facts = counts.reduce((sum, { count }) => sum + count, 0)
  const ran = tasks ? tasks.list.tasks.filter((task) => tasks.results[task.id]) : []
  const failed = ran.filter((task) => !tasks!.results[task.id]!.passed)
  const others = board ? otherWorktrees(board, info.path) : null

  return (
    <div className="compare-summary">
      <Tile
        label="Read"
        value={`${read} of ${plural(listed.length, 'file')}`}
        detail={again > 0 ? `${again} changed again since read` : `+${added} −${removed} lines`}
        meter={listed.length ? read / listed.length : 0}
        onOpen={() => onView('files')}
      />
      {uncommitted > 0 && (
        <Tile
          label="Uncommitted"
          value={plural(uncommitted, 'file')}
          detail="Since the last commit"
          onOpen={onUncommitted}
        />
      )}
      {standing && merging && (
        <Tile
          label="Commits"
          value={`↑${standing.ahead} ↓${standing.behind}`}
          detail={`Ahead of and behind ${info.target}`}
          data
        />
      )}
      {conflicts?.supported &&
        (conflicts.target.length > 0 ? (
          <Tile
            label="Merge"
            value={`${plural(conflicts.target.length, 'file')} would conflict`}
            detail={`With ${info.target}`}
            attention
            onOpen={() => onView('files')}
          />
        ) : (
          <Tile label="Merge" value="Clean" detail={`Into ${info.target}`} />
        ))}
      {conflicts && conflicts.branches.length > 0 && (
        <Tile
          label="Other branches"
          value={`Conflicts with ${conflicts.branches.length}`}
          detail={conflicts.branches.map((b) => b.branch).join(', ')}
          onOpen={() => onView('conflicts')}
        />
      )}
      {tasks && tasks.list.tasks.length > 0 && (
        <Tile
          label="Tasks"
          value={ran.length === 0 ? 'Not run' : failed.length > 0 ? `${failed.length} failed` : 'Passed'}
          detail={
            ran.length === 0
              ? 'No task has run on this code'
              : ran
                  .map((task) => {
                    const result = tasks.results[task.id]!
                    const state = result.state === 'current' ? '' : `, ${STATE_LABEL[result.state]}`
                    return `${task.name} ${result.passed ? 'passed' : 'failed'}${state}`
                  })
                  .join(' · ')
          }
          attention={failed.length > 0}
        />
      )}
      {findings && (
        <Tile
          label="Worth a second look"
          value={facts === 0 ? 'None' : String(facts)}
          detail={
            facts === 0 ? 'Nothing the checks flag' : counts.map(({ label, count }) => `${label} ${count}`).join(' · ')
          }
          attention={secrets > 0}
          onOpen={facts === 0 ? undefined : () => onView('files')}
        />
      )}
      {!!rework?.rewritten && (
        <Tile
          label="Rewritten"
          value={plural(rework.rewritten, 'line')}
          detail={`${Math.round((rework.rewritten / rework.written) * 100)}% of what was written`}
          onOpen={() => onView('files')}
        />
      )}
      {shape && shape.areas.length > 0 && (
        <Tile
          label="Structure"
          value={plural(shape.areas.length, 'folder')}
          detail={shape.readFirst.length > 0 ? `Read ${shape.readFirst[0].path} first` : 'Touched by the change'}
          onOpen={() => onView('structure')}
        />
      )}
      {others && others.count > 0 && (
        <Tile
          label="Worktrees"
          value={`${others.count} in flight`}
          detail={others.colliding > 0 ? `${others.colliding} colliding with this one` : 'None collide with this one'}
          attention={others.colliding > 0}
          onOpen={() => onView('worktrees')}
        />
      )}
    </div>
  )
}

function ruleCounts(findings: { rule: string }[], leftOut: Partial<Record<string, number>>) {
  return RISK_RULES.map(({ id, label }) => ({
    label: label.toLowerCase(),
    count: findings.filter((f) => f.rule === id).length + (leftOut[id] ?? 0),
  })).filter(({ count }) => count > 0)
}

// The board's other worktrees, and how many of them collide with this one.
function otherWorktrees(board: BoardInfo, path: string) {
  const here = board.columns.findIndex((c) => c.worktree.path === path)
  return {
    count: board.columns.length - (here >= 0 ? 1 : 0),
    colliding: here < 0 ? 0 : board.collisions.filter((c) => c.a === here || c.b === here).length,
  }
}

interface TileProps {
  label: string
  value: string
  detail: ReactNode
  attention?: boolean
  // A share from 0 to 1, drawn as a bar.
  meter?: number
  // The value is data, such as commit counts.
  data?: boolean
  onOpen?: () => void
}

function Tile({ label, value, detail, attention = false, meter, data = false, onOpen }: TileProps) {
  const content = (
    <>
      <span className="compare-tile-label">{label}</span>
      <span className={clsx('compare-tile-value', data && 'compare-tile-data')}>
        {attention && <TriangleAlert size={16} strokeWidth={1.75} aria-hidden="true" />}
        {value}
      </span>
      {meter !== undefined && (
        <span className="compare-tile-meter" aria-hidden="true">
          <span style={{ width: `${Math.round(meter * 100)}%` }} />
        </span>
      )}
      <span className="compare-tile-detail">{detail}</span>
    </>
  )
  const className = clsx('compare-tile', attention && 'compare-tile-attention')
  return onOpen ? (
    <button type="button" className={className} onClick={onOpen}>
      {content}
    </button>
  ) : (
    <div className={className}>{content}</div>
  )
}

export default CompareSummary

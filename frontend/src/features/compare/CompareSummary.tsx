import clsx from 'clsx'
import { useMemo, type ReactNode } from 'react'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import {
  ReadThroughInfo,
  ReadThroughService,
  TaskService,
  WorktreeService,
  type BoardInfo,
} from '@current-client-bindings/app'
import { plural } from '../../lib/plural'
import { RISK_RULES } from '../../lib/riskRules'
import { useAsyncData } from '../../lib/useAsyncData'
import { STATE_LABEL } from '../tasks/taskResult'
import type { CompareTabView } from './CompareView'

interface CompareSummaryProps {
  info: ReadThroughInfo
  onView: (view: CompareTabView) => void
}

// Where the change stands, a line for each thing worth knowing, each opening the
// view that shows it.
function CompareSummary({ info, onView }: CompareSummaryProps) {
  // Read again only when what's compared changes, not on every reload of the same change.
  const at = `${info.key}:${info.target}:${info.base}:${info.head}:${info.files.map((f) => f.newBlob).join()}`
  // eslint-disable-next-line react-hooks/exhaustive-deps -- a new info counts only when at changes
  const whole = useMemo(() => info, [at])
  const range = useMemo(() => new ReadThroughInfo({ ...whole, files: [] }), [whole])
  const keep = { keepData: true }
  const { data: findings } = useAsyncData(() => (range.base ? ReadThroughService.Findings(range) : null), [range], keep)
  const { data: conflicts } = useAsyncData(
    () => (range.base ? ReadThroughService.Conflicts(range) : null),
    [range],
    keep,
  )
  const { data: rework } = useAsyncData(() => (range.base ? ReadThroughService.Rework(range) : null), [range], keep)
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
  const secrets = findings?.findings.filter((f) => f.rule === 'secret').length ?? 0
  const facts =
    (findings?.findings.length ?? 0) +
    Object.values(findings?.leftOut ?? {}).reduce((sum: number, n) => sum + (n ?? 0), 0)
  const ran = tasks ? tasks.list.tasks.filter((task) => tasks.results[task.id]) : []
  const failed = ran.filter((task) => !tasks!.results[task.id]!.passed)
  const others = board ? otherWorktrees(board, info.path) : null

  return (
    <div className="compare-summary">
      <Statement onOpen={() => onView('files')}>
        {plural(listed.length, 'file')} changed · {read} read
        {again > 0 && ` · ${again} changed again`}
      </Statement>

      {conflicts?.supported &&
        (conflicts.target.length > 0 ? (
          <Statement tone="attention" onOpen={() => onView('files')}>
            Would conflict with {info.target} in {plural(conflicts.target.length, 'file')}
          </Statement>
        ) : (
          <Statement>Merges into {info.target} cleanly</Statement>
        ))}
      {conflicts && conflicts.branches.length > 0 && (
        <Statement onOpen={() => onView('conflicts')}>
          Would conflict with {plural(conflicts.branches.length, 'other branch', 'other branches')}:{' '}
          <span className="compare-data">{conflicts.branches.map((b) => b.branch).join(', ')}</span>
        </Statement>
      )}

      {tasks &&
        (ran.length === 0 ? (
          tasks.list.tasks.length > 0 && <Statement>No task has run on this code</Statement>
        ) : (
          <Statement tone={failed.length > 0 ? 'attention' : undefined}>
            {ran
              .map((task) => {
                const result = tasks.results[task.id]!
                const state = result.state === 'current' ? '' : `, ${STATE_LABEL[result.state]}`
                return `${task.name} ${result.passed ? 'passed' : 'failed'}${state}`
              })
              .join(' · ')}
          </Statement>
        ))}

      {findings &&
        (facts === 0 ? (
          <Statement>Nothing worth a second look</Statement>
        ) : (
          <Statement tone={secrets > 0 ? 'attention' : undefined} onOpen={() => onView('files')}>
            {plural(facts, 'thing')} worth a second look: {ruleCounts(findings.findings, findings.leftOut)}
          </Statement>
        ))}

      {!!rework?.rewritten && (
        <Statement onOpen={() => onView('files')}>
          {plural(rework.rewritten, 'line')} rewritten along the way,{' '}
          {Math.round((rework.rewritten / rework.written) * 100)}% of what was written
        </Statement>
      )}

      {shape && shape.areas.length > 0 && (
        <Statement onOpen={() => onView('structure')}>
          Touches {plural(shape.areas.length, 'folder')}
          {shape.readFirst.length > 0 && (
            <>
              , read <span className="compare-data">{shape.readFirst[0].path}</span> first
            </>
          )}
        </Statement>
      )}

      {others && others.count > 0 && (
        <Statement tone={others.colliding > 0 ? 'attention' : undefined} onOpen={() => onView('worktrees')}>
          {plural(others.count, 'other worktree')} in flight
          {others.colliding > 0 && `, ${others.colliding} colliding with this one`}
        </Statement>
      )}
    </div>
  )
}

function ruleCounts(findings: { rule: string }[], leftOut: Partial<Record<string, number>>): string {
  return RISK_RULES.map(({ id, label }) => ({
    label,
    count: findings.filter((f) => f.rule === id).length + (leftOut[id] ?? 0),
  }))
    .filter(({ count }) => count > 0)
    .map(({ label, count }) => `${label.toLowerCase()} ${count}`)
    .join(', ')
}

// The board's other worktrees, and how many of them collide with this one.
function otherWorktrees(board: BoardInfo, path: string) {
  const here = board.columns.findIndex((c) => c.worktree.path === path)
  return {
    count: board.columns.length - (here >= 0 ? 1 : 0),
    colliding: here < 0 ? 0 : board.collisions.filter((c) => c.a === here || c.b === here).length,
  }
}

interface StatementProps {
  tone?: 'attention'
  onOpen?: () => void
  children: ReactNode
}

function Statement({ tone, onOpen, children }: StatementProps) {
  const content = (
    <>
      {tone === 'attention' && <TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true" />}
      <span className="compare-statement-text">{children}</span>
      {onOpen && <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" className="compare-statement-go" />}
    </>
  )
  const className = clsx('compare-statement', tone && `compare-statement-${tone}`)
  return onOpen ? (
    <button type="button" className={className} onClick={onOpen}>
      {content}
    </button>
  ) : (
    <p className={className}>{content}</p>
  )
}

export default CompareSummary

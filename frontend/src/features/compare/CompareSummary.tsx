import clsx from 'clsx'
import { useMemo, type ReactNode } from 'react'
import { ChevronRight, CircleCheck, TriangleAlert } from 'lucide-react'
import {
  ExploreService,
  ReadThroughInfo,
  ReadThroughService,
  TaskService,
  WorktreeService,
  type BoardInfo,
  type ChangeArea,
  type ReadThroughStanding,
} from '@current-client-bindings/app'
import type { Commit } from '@current-client-bindings/core/rework'
import PathText from '../../components/git/PathText'
import { plural } from '../../lib/plural'
import { RISK_RULES } from '../../lib/riskRules'
import { shortSha } from '../../lib/text'
import { useAsyncData } from '../../lib/useAsyncData'
import { folderAreas, slotFinder } from '../explore/folderAreas'
import { STATE_LABEL } from '../tasks/taskResult'
import type { CompareScope, CompareTabView } from './CompareView'

const MOST_FOLDERS = 7

interface CompareSummaryProps {
  repoPath: string
  info: ReadThroughInfo
  scope: CompareScope
  standing: ReadThroughStanding | null
  // Files not committed yet, for a checked-out branch seen whole.
  uncommitted: number
  onView: (view: CompareTabView) => void
  onUncommitted: () => void
}

// Where the change stands: a line that sums it up, where it changed and how it was
// built, drawn from the change, and the checks beside them.
function CompareSummary({ repoPath, info, scope, standing, uncommitted, onView, onUncommitted }: CompareSummaryProps) {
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
  // The code map's folders, so a folder has the color it has in Map.
  const { data: code } = useAsyncData(() => ExploreService.Files(repoPath, 'HEAD').catch(() => null), [repoPath], keep)
  const slotOf = useMemo(() => slotFinder(folderAreas((code ?? []).filter((f) => f.kind !== 'lockfile'))), [code])

  const listed = info.files.filter((f) => !f.gone)
  const read = listed.filter((f) => f.read).length
  const again = info.files.filter((f) => f.again).length
  const added = listed.reduce((sum, f) => sum + f.added, 0)
  const removed = listed.reduce((sum, f) => sum + f.removed, 0)
  const readPaths = new Set(listed.filter((f) => f.read).map((f) => f.path))

  return (
    <div className="compare-summary">
      <header className="compare-headline">
        <div className="compare-headline-change">
          <span className="compare-headline-files">{plural(listed.length, 'file')} changed</span>
          <span className="compare-headline-facts">
            <span className="compare-added">+{added.toLocaleString()}</span>{' '}
            <span className="compare-removed">−{removed.toLocaleString()}</span>
            {standing && merging && (
              <>
                {' · '}
                {plural(standing.ahead, 'commit')} ahead, {standing.behind} behind {info.target}
              </>
            )}
            {scope === 'uncommitted' && ' · since the last commit'}
          </span>
        </div>
        <button type="button" className="compare-reading" onClick={() => onView('files')}>
          <span className="compare-reading-label">
            {read} of {listed.length} read{again > 0 && ` · ${again} changed again`}
          </span>
          <span className="compare-meter" aria-hidden="true">
            <span style={{ width: `${listed.length ? Math.round((read / listed.length) * 100) : 0}%` }} />
          </span>
        </button>
      </header>

      <div className="compare-dashboard">
        <div className="compare-dashboard-main">
          {shape && shape.areas.length > 0 && (
            <Panel title="Where it changed" onOpen={() => onView('structure')} open="Structure">
              <Folders areas={shape.areas} slotOf={slotOf} readPaths={readPaths} />
              {shape.readFirst.length > 0 && (
                <p className="compare-panel-note">
                  Read <span className="compare-data">{shape.readFirst[0].path}</span> first
                </p>
              )}
            </Panel>
          )}
          {rework && rework.commits.length > 0 && (
            <Panel title="How it was built" onOpen={() => onView('files')} open="Files">
              <Commits commits={rework.commits} />
              <p className="compare-panel-note">
                {plural(rework.commits.length, 'commit')}
                {rework.rewritten > 0 &&
                  ` · ${plural(rework.rewritten, 'line')} rewritten along the way, ${Math.round((rework.rewritten / rework.written) * 100)}% of what was written`}
                {rework.capped && ' · the newest read'}
              </p>
            </Panel>
          )}
        </div>

        <Panel title="Checks">
          <ul className="compare-checks">
            {uncommitted > 0 && (
              <Check label="Uncommitted" value={plural(uncommitted, 'file')} onOpen={onUncommitted} />
            )}
            {conflicts?.supported &&
              (conflicts.target.length > 0 ? (
                <Check
                  label="Merge"
                  value={`${plural(conflicts.target.length, 'file')} would conflict with ${info.target}`}
                  attention
                  onOpen={() => onView('files')}
                />
              ) : (
                <Check label="Merge" value={`Clean into ${info.target}`} ok />
              ))}
            {conflicts && conflicts.branches.length > 0 && (
              <Check
                label="Other branches"
                value={`Conflicts with ${conflicts.branches.length}`}
                detail={conflicts.branches.map((b) => b.branch).join(', ')}
                onOpen={() => onView('conflicts')}
              />
            )}
            {tasks && tasks.list.tasks.length > 0 && <TaskCheck {...tasks} />}
            {findings && <SecondLookCheck {...findings} onOpen={() => onView('files')} />}
            {board && <WorktreeCheck board={board} path={info.path} onOpen={() => onView('worktrees')} />}
          </ul>
        </Panel>
      </div>
    </div>
  )
}

interface PanelProps {
  title: string
  // Where the heading's link goes, and what it's called.
  onOpen?: () => void
  open?: string
  children: ReactNode
}

function Panel({ title, onOpen, open, children }: PanelProps) {
  return (
    <section className="compare-panel" aria-label={title}>
      <h3 className="compare-panel-title">
        {title}
        {onOpen && (
          <button type="button" className="compare-panel-open" onClick={onOpen}>
            {open}
            <ChevronRight size={12} strokeWidth={1.75} aria-hidden="true" />
          </button>
        )}
      </h3>
      {children}
    </section>
  )
}

// A row a folder, in its code map color, with a bar for its lines and how many of
// its files are read.
function Folders({
  areas,
  slotOf,
  readPaths,
}: {
  areas: ChangeArea[]
  slotOf: (path: string) => number
  readPaths: Set<string>
}) {
  const ranked = [...areas].sort((a, b) => b.added + b.removed - (a.added + a.removed))
  const shown = ranked.slice(0, MOST_FOLDERS)
  const most = Math.max(1, ...shown.map((a) => a.added + a.removed))
  const more = ranked.length - shown.length
  return (
    <ul className="compare-folders">
      {shown.map((area) => {
        const slot = slotOf(area.files[0] ?? `${area.path}/`)
        const lines = area.added + area.removed
        return (
          <li key={area.path}>
            <PathText path={area.path || 'Top folder'} className="compare-folder-name" />
            <span className="compare-folder-bar" aria-hidden="true">
              <span
                className={`compare-folder-fill compare-folder-${slot || 'other'}`}
                style={{ width: `${Math.max(2, (lines / most) * 100)}%` }}
              />
            </span>
            <span className="compare-folder-lines">
              <span className="compare-added">+{area.added}</span>{' '}
              <span className="compare-removed">−{area.removed}</span>
            </span>
            <span className="compare-folder-read">
              {area.files.filter((path) => readPaths.has(path)).length}/{area.files.length} read
            </span>
          </li>
        )
      })}
      {more > 0 && <li className="compare-folders-more">{plural(more, 'more folder')}</li>}
    </ul>
  )
}

// A bar a commit, oldest first, as tall as the lines it wrote, with what it
// rewrote of earlier commits marked at its foot.
function Commits({ commits }: { commits: Commit[] }) {
  const most = Math.max(1, ...commits.map((c) => c.written + c.rewritten))
  return (
    <div className="compare-commits" role="img" aria-label={`${plural(commits.length, 'commit')}, oldest first`}>
      {commits.map((c) => (
        <span
          key={c.sha}
          className="compare-commit"
          title={`${shortSha(c.sha)} ${c.subject}\n${plural(c.written, 'line')} written${c.rewritten ? `, ${c.rewritten} rewritten` : ''}`}
          data-tooltip-place="above"
        >
          <span className="compare-commit-written" style={{ height: `${(c.written / most) * 100}%` }} />
          {c.rewritten > 0 && (
            <span className="compare-commit-rewritten" style={{ height: `${(c.rewritten / most) * 100}%` }} />
          )}
        </span>
      ))}
    </div>
  )
}

interface CheckProps {
  label: string
  value: string
  detail?: string
  attention?: boolean
  ok?: boolean
  onOpen?: () => void
}

function Check({ label, value, detail, attention = false, ok = false, onOpen }: CheckProps) {
  const Icon = attention ? TriangleAlert : ok ? CircleCheck : null
  const content = (
    <>
      <span className="compare-check-label">{label}</span>
      <span className="compare-check-value">
        {Icon && <Icon size={14} strokeWidth={1.75} aria-hidden="true" />}
        {value}
      </span>
      {detail && <span className="compare-check-detail">{detail}</span>}
      {onOpen && <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" className="compare-check-go" />}
    </>
  )
  const className = clsx('compare-check', attention && 'compare-check-attention')
  return (
    <li>
      {onOpen ? (
        <button type="button" className={className} onClick={onOpen}>
          {content}
        </button>
      ) : (
        <div className={className}>{content}</div>
      )}
    </li>
  )
}

function TaskCheck({
  list,
  results,
}: {
  list: { tasks: { id: string; name: string }[] }
  results: Partial<Record<string, { passed: boolean; state: string }>>
}) {
  const ran = list.tasks.filter((task) => results[task.id])
  const failed = ran.filter((task) => !results[task.id]!.passed)
  return (
    <Check
      label="Tasks"
      value={ran.length === 0 ? 'Not run on this code' : failed.length > 0 ? `${failed.length} failed` : 'Passed'}
      detail={ran
        .map((task) => {
          const result = results[task.id]!
          const state = result.state === 'current' ? '' : `, ${STATE_LABEL[result.state]}`
          return `${task.name} ${result.passed ? 'passed' : 'failed'}${state}`
        })
        .join(' · ')}
      attention={failed.length > 0}
      ok={ran.length > 0 && failed.length === 0}
    />
  )
}

function SecondLookCheck({
  findings,
  leftOut,
  onOpen,
}: {
  findings: { rule: string }[]
  leftOut: Partial<Record<string, number>>
  onOpen: () => void
}) {
  const counts = RISK_RULES.map(({ id, label }) => ({
    label: label.toLowerCase(),
    count: findings.filter((f) => f.rule === id).length + (leftOut[id] ?? 0),
  })).filter(({ count }) => count > 0)
  const total = counts.reduce((sum, { count }) => sum + count, 0)
  return total === 0 ? (
    <Check label="Second look" value="Nothing flagged" ok />
  ) : (
    <Check
      label="Second look"
      value={plural(total, 'thing')}
      detail={counts.map(({ label, count }) => `${label} ${count}`).join(' · ')}
      attention={findings.some((f) => f.rule === 'secret')}
      onOpen={onOpen}
    />
  )
}

// The board's other worktrees, and how many of them collide with this one.
function WorktreeCheck({ board, path, onOpen }: { board: BoardInfo; path: string; onOpen: () => void }) {
  const here = board.columns.findIndex((c) => c.worktree.path === path)
  const count = board.columns.length - (here >= 0 ? 1 : 0)
  const colliding = here < 0 ? 0 : board.collisions.filter((c) => c.a === here || c.b === here).length
  if (count === 0) return null
  return (
    <Check
      label="Worktrees"
      value={`${count} in flight`}
      detail={colliding > 0 ? `${colliding} colliding with this one` : 'None collide with this one'}
      attention={colliding > 0}
      onOpen={onOpen}
    />
  )
}

export default CompareSummary

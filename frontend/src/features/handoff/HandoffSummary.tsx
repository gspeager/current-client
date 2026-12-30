import clsx from 'clsx'
import { useMemo, type ReactNode } from 'react'
import { ChevronRight, CircleCheck, CircleX, TriangleAlert } from 'lucide-react'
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
import { movedText } from '../diff/moves'
import { folderAreas, slotFinder } from '../explore/folderAreas'
import { STATE_LABEL, summarizeResults } from '../tasks/taskResult'
import type { HandoffScope, HandoffTabView } from './HandoffView'

const MOST_FOLDERS = 7

interface HandoffSummaryProps {
  repoPath: string
  info: ReadThroughInfo
  scope: HandoffScope
  standing: ReadThroughStanding | null
  // Files not committed yet, for a checked-out branch seen whole.
  uncommitted: number
  onView: (view: HandoffTabView) => void
  onUncommitted: () => void
}

// Where the change stands: a line that sums it up, where it changed and how it was
// built, drawn from the change, and the checks beside them.
function HandoffSummary({ repoPath, info, scope, standing, uncommitted, onView, onUncommitted }: HandoffSummaryProps) {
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
  const { data: moves } = useAsyncData(() => (range.base ? ReadThroughService.Moves(range) : null), [range], keep)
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
    <div className="handoff-summary">
      <header className="handoff-headline">
        <div className="handoff-headline-change">
          <span className="handoff-headline-files">{plural(listed.length, 'file')} changed</span>
          <span className="handoff-headline-facts">
            <span className="handoff-added">+{added.toLocaleString()}</span>{' '}
            <span className="handoff-removed">−{removed.toLocaleString()}</span>
            {standing && merging && (
              <>
                {' · '}
                {plural(standing.ahead, 'commit')} ahead, {standing.behind} behind {info.target}
              </>
            )}
            {scope === 'uncommitted' && ' · since the last commit'}
            {!!moves?.moved && ` · ${movedText(moves)}`}
          </span>
        </div>
        <button type="button" className="handoff-reading" onClick={() => onView('files')}>
          <span className="handoff-reading-label">
            {read} of {plural(listed.length, 'file')} read{again > 0 && ` · ${again} changed again`}
          </span>
          <span className="handoff-meter" aria-hidden="true">
            <span style={{ width: `${listed.length ? Math.round((read / listed.length) * 100) : 0}%` }} />
          </span>
        </button>
      </header>

      <div className="handoff-dashboard">
        <div className="handoff-dashboard-main">
          {shape && shape.areas.length > 0 && (
            <Panel title="Where it changed" onOpen={() => onView('structure')} open="Structure">
              <Folders areas={shape.areas} slotOf={slotOf} readPaths={readPaths} />
              {shape.readFirst.length > 0 && (
                <p className="handoff-panel-note">
                  Read <span className="handoff-data">{shape.readFirst[0].path}</span> first
                </p>
              )}
            </Panel>
          )}
          {rework && rework.commits.length > 0 && (
            <Panel title="How it was built" onOpen={() => onView('files')} open="Files">
              <Commits commits={rework.commits} />
              <p className="handoff-panel-note">
                Lines written in each of {plural(rework.commits.length, 'commit')}, oldest first
                {rework.rewritten > 0 &&
                  ` · ${plural(rework.rewritten, 'line')} rewritten along the way, ${Math.round((rework.rewritten / rework.written) * 100)}% of what was written`}
                {rework.capped && ' · the newest read'}
              </p>
            </Panel>
          )}
        </div>

        <Panel title="Checks">
          <ul className="handoff-checks">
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
                attention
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
    <section className="handoff-panel" aria-label={title}>
      <h3 className="handoff-panel-title">
        {title}
        {onOpen && (
          <button type="button" className="handoff-panel-open" onClick={onOpen}>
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
    <ul className="handoff-folders">
      {shown.map((area) => {
        const slot = slotOf(area.files[0] ?? `${area.path}/`)
        const lines = area.added + area.removed
        return (
          <li key={area.path}>
            <PathText path={area.path || 'Top folder'} className="handoff-folder-name" />
            <span className="handoff-folder-bar" aria-hidden="true">
              <span
                className={`handoff-folder-fill handoff-folder-${slot || 'other'}`}
                style={{ width: `${Math.max(2, (lines / most) * 100)}%` }}
              />
            </span>
            <span className="handoff-folder-lines">
              <span className="handoff-added">+{area.added}</span>{' '}
              <span className="handoff-removed">−{area.removed}</span>
            </span>
            <span className="handoff-folder-read">
              {area.files.filter((path) => readPaths.has(path)).length}/{area.files.length} read
            </span>
          </li>
        )
      })}
      {more > 0 && <li className="handoff-folders-more">{plural(more, 'more folder')}</li>}
    </ul>
  )
}

// A bar a commit, oldest first, as tall as the lines it wrote, with what it
// rewrote of earlier commits marked at its foot.
function Commits({ commits }: { commits: Commit[] }) {
  const most = Math.max(1, ...commits.map((c) => c.written + c.rewritten))
  return (
    <div className="handoff-commits" role="img" aria-label={`${plural(commits.length, 'commit')}, oldest first`}>
      {commits.map((c) => (
        <span
          key={c.sha}
          className="handoff-commit"
          title={`${shortSha(c.sha)} ${c.subject}\n${plural(c.written, 'line')} written${c.rewritten ? `, ${c.rewritten} rewritten` : ''}`}
          data-tooltip-place="above"
        >
          <span className="handoff-commit-written" style={{ height: `${(c.written / most) * 100}%` }} />
          {c.rewritten > 0 && (
            <span className="handoff-commit-rewritten" style={{ height: `${(c.rewritten / most) * 100}%` }} />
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
  // Something is wrong now, rather than likely to be later.
  failed?: boolean
  ok?: boolean
  onOpen?: () => void
}

function Check({ label, value, detail, attention = false, failed = false, ok = false, onOpen }: CheckProps) {
  const Icon = failed ? CircleX : attention ? TriangleAlert : ok ? CircleCheck : null
  const content = (
    <>
      <span className="handoff-check-label">{label}</span>
      <span className="handoff-check-value">
        {Icon && <Icon size={14} strokeWidth={1.75} aria-hidden="true" />}
        {value}
      </span>
      {detail && <span className="handoff-check-detail">{detail}</span>}
      {onOpen && <ChevronRight size={14} strokeWidth={1.75} aria-hidden="true" className="handoff-check-go" />}
    </>
  )
  const className = clsx(
    'handoff-check',
    failed ? 'handoff-check-failed' : attention ? 'handoff-check-attention' : ok && 'handoff-check-ok',
  )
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
  const value = ran.length === 0 ? 'Not run on this code' : summarizeResults(ran.map((task) => results[task.id]!))
  return (
    <Check
      label="Tasks"
      value={value}
      detail={ran
        .map((task) => {
          const result = results[task.id]!
          const state = result.state === 'current' ? '' : `, ${STATE_LABEL[result.state]}`
          return `${task.name} ${result.passed ? 'passed' : 'failed'}${state}`
        })
        .join(' · ')}
      failed={ran.some((task) => !results[task.id]!.passed)}
      ok={value === 'Passed'}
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
      value={`${plural(total, 'place')} to check`}
      detail={counts.map(({ label, count }) => `${label}: ${count}`).join(' · ')}
      failed={findings.some((f) => f.rule === 'secret')}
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
      value={
        colliding > 0 ? `${colliding} ${colliding === 1 ? 'changes' : 'change'} the same files` : 'No files in common'
      }
      detail={`${plural(count, 'other worktree')} with work in progress`}
      attention={colliding > 0}
      ok={colliding === 0}
      onOpen={onOpen}
    />
  )
}

export default HandoffSummary

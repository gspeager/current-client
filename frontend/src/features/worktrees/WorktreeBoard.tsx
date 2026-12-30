import { Children, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import {
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FolderOpen,
  Play,
  Square,
  SquareTerminal,
  TriangleAlert,
} from 'lucide-react'
import type { BoardColumn, BoardInfo, BoardTask } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import LoadingLine from '../../components/chrome/LoadingLine'
import Modal from '../../components/chrome/Modal'
import BranchPill from '../../components/git/BranchPill'
import { CIIcon } from '../../components/git/CIIcon'
import ConflictGrid, { type GridCell } from '../../components/git/ConflictGrid'
import DiffStat from '../../components/git/DiffStat'
import PathText from '../../components/git/PathText'
import StatusBadge from '../../components/git/StatusBadge'
import { useLaneColors } from '../../lib/laneColor'
import { baseName } from '../../lib/paths'
import { plural } from '../../lib/plural'
import { shortSha } from '../../lib/text'
import TaskResultMark from '../tasks/TaskResultMark'
import type { useTasks } from '../tasks/useTasks'
import { useOpenReadThrough } from '../../lib/readThrough'
import { readingText, useReadingProgress } from '../../lib/useReadingProgress'
import { useBoard } from './useBoard'
import '../../components/chrome/dialog.scss'
import './WorktreeBoard.scss'

const UNPREDICTED: Record<string, string> = {
  git: 'Predicting collisions needs Git 2.38 or newer.',
  partial: 'Collisions aren’t predicted in a partial clone, where merging fetches what was left out.',
}

interface WorktreeBoardProps {
  repoPath: string
  onOpenRepository: (path: string) => void
  // Not given when there's no terminal.
  onOpenTerminal?: (path: string) => void
  // Not given when nothing can be run. Results that exist are shown all the same.
  tasks?: Pick<ReturnType<typeof useTasks>, 'run' | 'stop' | 'error' | 'ended'>
  onNewWorktree: () => void
  // Changes when a Read through closes, so what was read since is counted.
  readingKey?: unknown
  onClose: () => void
}

// A folder's name, or its path where another has the same name.
function namesOf(columns: BoardColumn[]): string[] {
  const names = columns.map((c) => baseName(c.worktree.path))
  return names.map((name, i) => (names.indexOf(name) === names.lastIndexOf(name) ? name : columns[i].worktree.path))
}

// For each column, its colliding files and the names of the columns they collide
// with, the base among them.
function collidingFiles(board: BoardInfo, names: string[]): Map<string, string[]>[] {
  const byColumn = names.map(() => new Map<string, string[]>())
  const add = (column: number, file: string, other: string) => {
    const others = byColumn[column].get(file) ?? []
    if (!others.includes(other)) byColumn[column].set(file, [...others, other])
  }
  for (const { a, b, files } of board.collisions) {
    for (const file of files) {
      add(a, file, names[b])
      add(b, file, names[a])
    }
  }
  board.columns.forEach((column, i) => column.baseConflicts.forEach((file) => add(i, file, board.base)))
  return byColumn
}

function WorktreeBoard({
  repoPath,
  onOpenRepository,
  onOpenTerminal,
  tasks,
  onNewWorktree,
  readingKey,
  onClose,
}: WorktreeBoardProps) {
  const { board, error, refresh } = useBoard(repoPath, tasks?.ended)
  const names = useMemo(() => namesOf(board?.columns ?? []), [board])
  const colliding = useMemo(() => (board ? collidingFiles(board, names) : []), [board, names])

  return (
    <Modal
      title="Worktree board"
      onClose={onClose}
      className="worktree-board-panel"
      placement="sheet"
      headerContent={
        <button type="button" className="worktree-board-new" onClick={onNewWorktree}>
          New worktree
        </button>
      }
    >
      <div className="worktree-board" aria-busy={!board && !error}>
        <DialogError>{error ?? tasks?.error}</DialogError>
        {!board && !error && <LoadingLine className="dialog-message">Reading each worktree…</LoadingLine>}
        {board && (
          <>
            <Columns>
              {board.columns.map((column, i) => (
                <Column
                  key={column.worktree.path}
                  repoPath={repoPath}
                  readingKey={readingKey}
                  name={names[i]}
                  column={column}
                  base={board.base}
                  colliding={colliding[i]}
                  onOpen={onOpenRepository}
                  onTerminal={onOpenTerminal}
                  onRun={tasks && ((task) => void tasks.run(task.task, column.worktree.path).then(refresh))}
                  onStop={tasks && ((task) => tasks.stop(task.task.id, column.worktree.path))}
                />
              ))}
            </Columns>
            {board.more > 0 && <p className="dialog-note">{plural(board.more, 'more worktree')} not shown.</p>}
            {board.unpredicted ? (
              <p className="dialog-note">{UNPREDICTED[board.unpredicted]}</p>
            ) : (
              names.length > 1 && <Collisions board={board} names={names} />
            )}
          </>
        )}
      </div>
    </Modal>
  )
}

// The row of columns, and how many are past each edge. The cues keep their place
// at either end, so nothing moves under the pointer.
function Columns({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null)
  const [before, setBefore] = useState(0)
  const [more, setMore] = useState(0)
  const [scrolls, setScrolls] = useState(false)
  const count = Children.count(children)

  useEffect(() => {
    const el = row.current
    if (!el) return
    const update = () => {
      const { left, right } = el.getBoundingClientRect()
      const boxes = [...el.children].map((column) => column.getBoundingClientRect())
      setBefore(boxes.filter((box) => box.left < left - 1).length)
      setMore(boxes.filter((box) => box.right > right + 1).length)
      setScrolls(el.scrollWidth > el.clientWidth + 1)
    }
    update()
    el.addEventListener('scroll', update, { passive: true })
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update)
    observer?.observe(el)
    return () => {
      el.removeEventListener('scroll', update)
      observer?.disconnect()
    }
  }, [count])

  const scroll = (pages: number) => row.current?.scrollBy({ left: row.current.clientWidth * 0.8 * pages })

  return (
    <>
      <div ref={row} className="worktree-board-columns">
        {children}
      </div>
      {scrolls && (
        <div className="worktree-board-cues" aria-hidden="true">
          <button type="button" data-shown={before > 0} tabIndex={-1} onClick={() => scroll(-1)}>
            <ChevronLeft size={12} strokeWidth={1.75} />
            {before} before
          </button>
          <button type="button" data-shown={more > 0} tabIndex={-1} onClick={() => scroll(1)}>
            {more} more
            <ChevronRight size={12} strokeWidth={1.75} />
          </button>
        </div>
      )}
    </>
  )
}

// How many of a list's rows are in view. The list keeps the height of the rows it
// wants as its basis, so cutting it to fewer doesn't change the room it's given.
// A list longer than the window has room for ends with how many more there are.
function useRowsInView(wanted: number) {
  const list = useRef<HTMLUListElement>(null)
  const [inView, setInView] = useState(wanted)

  useEffect(() => {
    const el = list.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      const row = el.firstElementChild?.getBoundingClientRect().height
      if (row) setInView(Math.floor((el.clientHeight + 1) / row))
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  return [list, Math.max(1, Math.min(inView, wanted))] as const
}

interface ColumnProps {
  repoPath: string
  readingKey: unknown
  name: string
  column: BoardColumn
  base: string
  colliding: Map<string, string[]>
  onOpen: (path: string) => void
  onTerminal?: (path: string) => void
  onRun?: (task: BoardTask) => void
  onStop?: (task: BoardTask) => void
}

function Column({
  repoPath,
  readingKey,
  name,
  column,
  base,
  colliding,
  onOpen,
  onTerminal,
  onRun,
  onStop,
}: ColumnProps) {
  const { branchColor } = useLaneColors()
  const readThrough = useOpenReadThrough()
  const { worktree, files } = column
  // Read again when the work changes, not on every read of the board.
  const readingAt = useMemo(() => ({}), [worktree.head, column.tree, readingKey]) // eslint-disable-line react-hooks/exhaustive-deps
  const reading = useReadingProgress(repoPath, worktree.missing ? null : { path: worktree.path }, readingAt)
  // The base against itself has only its uncommitted work, which isn't a change to read.
  const ownTarget =
    !!reading &&
    !!worktree.branch &&
    (reading.target === worktree.branch || reading.target.endsWith(`/${worktree.branch}`))
  const changed = new Set(files.map((file) => file.path))
  // Colliding files committed on the branch, which the uncommitted list doesn't hold.
  const committed = [...colliding.keys()].filter((path) => !changed.has(path))
  const listed = [...committed.map((path) => ({ path, status: '' })), ...files]
  const total = committed.length + column.changed
  const wanted = listed.length + (total > listed.length ? 1 : 0)
  const [fileList, rows] = useRowsInView(wanted)
  const shown = total <= rows ? listed : listed.slice(0, rows - 1)
  const more = total - shown.length
  return (
    <section className="worktree-column" aria-label={name}>
      <header className="worktree-column-head">
        <h3 className="worktree-column-name" title={worktree.path}>
          {name}
        </h3>
        {!worktree.missing && (
          <div className="worktree-column-actions">
            <button
              type="button"
              aria-label={`Read through ${name}`}
              title="Read through its changes"
              data-tooltip-place="above"
              onClick={() => readThrough({ path: worktree.path })}
            >
              <BookOpen size={16} strokeWidth={1.75} aria-hidden="true" />
            </button>
            {!worktree.current && (
              <button
                type="button"
                aria-label={`Open ${name}`}
                title="Open as a repository"
                data-tooltip-place="above"
                onClick={() => onOpen(worktree.path)}
              >
                <FolderOpen size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
            {onTerminal && (
              <button
                type="button"
                aria-label={`Terminal in ${name}`}
                title="Open a terminal here"
                data-tooltip-place="above"
                onClick={() => onTerminal(worktree.path)}
              >
                <SquareTerminal size={16} strokeWidth={1.75} aria-hidden="true" />
              </button>
            )}
          </div>
        )}
      </header>
      <div className="worktree-column-branch">
        {worktree.branch ? (
          <BranchPill name={worktree.branch} color={branchColor(worktree.branch, worktree.current)} />
        ) : (
          <span className="worktree-column-detached">detached {shortSha(worktree.head)}</span>
        )}
        {worktree.current && <span className="worktree-row-badge">current</span>}
        {worktree.locked && <span className="worktree-row-badge">locked</span>}
        {worktree.missing && <span className="worktree-row-badge worktree-row-badge-missing">missing</span>}
        {column.running && onTerminal && (
          <span className="worktree-row-badge worktree-column-running" title="A process is running in its terminal">
            <Play size={10} strokeWidth={2} aria-hidden="true" />
            running
          </span>
        )}
      </div>
      {column.problem ? (
        <DialogError>{column.problem}</DialogError>
      ) : (
        !worktree.missing && (
          <>
            <p className="worktree-column-facts">
              {column.changed > 0 ? (
                <>
                  <span className="worktree-column-counts">{column.changed}</span>{' '}
                  {column.changed === 1 ? 'changed file' : 'changed files'}
                </>
              ) : (
                'No changes'
              )}
              <DiffStat added={column.added} removed={column.removed} binary={false} />
            </p>
            {base &&
              (worktree.branch === base ? (
                <p className="worktree-column-facts worktree-column-base">Base branch</p>
              ) : (
                <p className="worktree-column-facts" title={`Commits ahead of and behind ${base}`}>
                  <span className="worktree-column-counts">
                    ↑{column.ahead} ↓{column.behind}
                  </span>
                  <span className="worktree-column-base-name">{base}</span>
                </p>
              ))}
            {column.baseConflicts.length > 0 && (
              <p
                className="worktree-column-facts worktree-column-conflicts"
                title={column.baseConflicts.join('\n')}
                data-tooltip-place="below"
              >
                <TriangleAlert size={12} strokeWidth={1.75} aria-hidden="true" />
                Would conflict with {base} in {plural(column.baseConflicts.length, 'file')}
              </p>
            )}
            {reading && !ownTarget && (
              <button
                type="button"
                className="worktree-column-reading"
                title={`Read through against ${reading.target}`}
                data-tooltip-place="below"
                onClick={() => readThrough({ path: worktree.path })}
              >
                <BookOpen size={12} strokeWidth={1.75} aria-hidden="true" />
                {readingText(reading, true)}
              </button>
            )}
            {column.skipped > 0 && (
              <p className="dialog-note">{plural(column.skipped, 'large untracked file')} not counted.</p>
            )}
            {column.tasks.length > 0 && (
              <ul className="worktree-column-tasks">
                {column.tasks.map((task) => (
                  <ColumnTask key={task.task.id} task={task} worktree={name} onRun={onRun} onStop={onStop} />
                ))}
              </ul>
            )}
            <ul ref={fileList} className="worktree-column-files" style={{ '--rows': wanted } as CSSProperties}>
              {shown.map(({ path, status }) => {
                const others = colliding.get(path)
                return (
                  <li key={path} className={others ? 'worktree-column-colliding' : undefined}>
                    {status ? (
                      <StatusBadge status={status} />
                    ) : (
                      <span className="worktree-column-committed" role="img" aria-label="Committed" title="Committed" />
                    )}
                    <PathText path={path} />
                    {others && (
                      <span
                        className="worktree-column-warning"
                        role="img"
                        aria-label={`Collides with ${others.join(', ')}`}
                        title={`Collides with ${others.join(', ')}`}
                        data-tooltip-place="right"
                      >
                        <TriangleAlert size={12} strokeWidth={1.75} aria-hidden="true" />
                      </span>
                    )}
                  </li>
                )
              })}
              {more > 0 && <li>{plural(more, 'more file')}</li>}
            </ul>
          </>
        )
      )}
    </section>
  )
}

interface ColumnTaskProps {
  task: BoardTask
  worktree: string
  onRun?: (task: BoardTask) => void
  onStop?: (task: BoardTask) => void
}

function ColumnTask({ task, worktree, onRun, onStop }: ColumnTaskProps) {
  const { name } = task.task
  const { result, running } = task
  const label = running ? `Stop ${name} in ${worktree}` : `Run ${name} in ${worktree}`
  const act = running ? onStop : onRun
  const Icon = running ? Square : Play
  return (
    <li>
      {act && (
        <button type="button" aria-label={label} title={label} data-tooltip-place="left" onClick={() => act(task)}>
          <Icon size={16} strokeWidth={1.75} />
        </button>
      )}
      <span className="worktree-column-task-name" title={task.task.command}>
        {name}
      </span>
      {result && !running ? (
        <TaskResultMark result={result} when />
      ) : (
        <span className="worktree-column-result">
          {running && <CIIcon status="running" size={12} />}
          {running ? 'Running' : 'Not run'}
        </span>
      )}
    </li>
  )
}

function Collisions({ board, names }: { board: BoardInfo; names: string[] }) {
  // By name, which a worktree added or removed doesn't change.
  const [selected, setSelected] = useState<[string, string] | null>(null)
  const cell = (a: number, b: number): GridCell => {
    const same = (x: number, y: number) => (x === a && y === b) || (x === b && y === a)
    const found = board.collisions.find((c) => same(c.a, c.b))
    if (found) return { files: found.files }
    return board.unchecked.some(([x, y]) => same(x, y)) ? 'unchecked' : 'clean'
  }
  const [a, b] = (selected ?? []).map((name) => names.indexOf(name))
  return (
    <section className="worktree-board-collisions" aria-label="Collisions">
      <h3 className="worktree-column-name">Collisions</h3>
      <ConflictGrid
        label="Collisions between worktrees, uncommitted work included"
        names={names}
        cell={cell}
        selected={selected && a >= 0 && b >= 0 ? [a, b] : null}
        onSelect={(x, y) => setSelected([names[x], names[y]])}
        clean="don’t collide."
      />
    </section>
  )
}

export default WorktreeBoard

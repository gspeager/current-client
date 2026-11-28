import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BookOpen, ChevronRight, FolderOpen, Play, Square, SquareTerminal, TriangleAlert } from 'lucide-react'
import type { BoardColumn, BoardInfo, BoardTask } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import Modal from '../../components/chrome/Modal'
import BranchPill from '../../components/git/BranchPill'
import ConflictGrid, { OpenedPair, type GridCell } from '../../components/git/ConflictGrid'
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
  onClose: () => void
}

// A folder's name, or its path where another has the same name.
function namesOf(columns: BoardColumn[]): string[] {
  const names = columns.map((c) => baseName(c.worktree.path))
  return names.map((name, i) => (names.indexOf(name) === names.lastIndexOf(name) ? name : columns[i].worktree.path))
}

// For each column, its colliding files and the names of the columns they collide with.
function collidingFiles(board: BoardInfo, names: string[]): Map<string, string[]>[] {
  const byColumn = names.map(() => new Map<string, string[]>())
  const add = (column: number, file: string, other: number) =>
    byColumn[column].set(file, [...(byColumn[column].get(file) ?? []), names[other]])
  for (const { a, b, files } of board.collisions) {
    for (const file of files) {
      add(a, file, b)
      add(b, file, a)
    }
  }
  return byColumn
}

function WorktreeBoard({
  repoPath,
  onOpenRepository,
  onOpenTerminal,
  tasks,
  onNewWorktree,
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
      headerContent={
        <button type="button" className="worktree-board-new" onClick={onNewWorktree}>
          New worktree
        </button>
      }
    >
      <div className="worktree-board">
        <DialogError>{error ?? tasks?.error}</DialogError>
        {!board && !error && <p className="dialog-message">Reading each worktree…</p>}
        {board && (
          <>
            <Columns>
              {board.columns.map((column, i) => (
                <Column
                  key={column.worktree.path}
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

// The row of columns, and how many are past its right edge. The cue keeps its place
// once the last column is reached, so nothing moves under the pointer.
function Columns({ children }: { children: ReactNode }) {
  const row = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState(0)
  const [scrolls, setScrolls] = useState(false)

  useEffect(() => {
    const el = row.current
    if (!el) return
    const update = () => {
      const edge = el.getBoundingClientRect().right
      setMore([...el.children].filter((column) => column.getBoundingClientRect().right > edge + 1).length)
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
  }, [children])

  return (
    <>
      <div ref={row} className="worktree-board-columns">
        {children}
      </div>
      {scrolls && (
        <button
          type="button"
          className="worktree-board-more"
          data-more={more > 0}
          tabIndex={-1}
          aria-hidden="true"
          onClick={() => row.current?.scrollBy({ left: row.current.clientWidth * 0.8 })}
        >
          {more} more
          <ChevronRight size={12} strokeWidth={1.75} />
        </button>
      )}
    </>
  )
}

interface ColumnProps {
  name: string
  column: BoardColumn
  base: string
  colliding: Map<string, string[]>
  onOpen: (path: string) => void
  onTerminal?: (path: string) => void
  onRun?: (task: BoardTask) => void
  onStop?: (task: BoardTask) => void
}

function Column({ name, column, base, colliding, onOpen, onTerminal, onRun, onStop }: ColumnProps) {
  const { branchColor } = useLaneColors()
  const readThrough = useOpenReadThrough()
  const { worktree, files } = column
  const changed = new Set(files.map((file) => file.path))
  // Colliding files committed on the branch, which the uncommitted list doesn't hold.
  const committed = [...colliding.keys()].filter((path) => !changed.has(path))
  const listed = [...committed.map((path) => ({ path, status: '' })), ...files]
  const more = column.changed - files.length
  return (
    <section className="worktree-column" aria-label={name}>
      <h3 className="worktree-column-name" title={worktree.path}>
        {name}
      </h3>
      {!worktree.missing && (
        <div className="worktree-column-actions">
          {!worktree.current && (
            <button
              type="button"
              aria-label={`Open ${name}`}
              title="Open as a repository"
              onClick={() => onOpen(worktree.path)}
            >
              <FolderOpen size={12} strokeWidth={1.75} aria-hidden="true" />
              Open
            </button>
          )}
          {onTerminal && (
            <button
              type="button"
              aria-label={`Terminal in ${name}`}
              title="Open a terminal here"
              onClick={() => onTerminal(worktree.path)}
            >
              <SquareTerminal size={12} strokeWidth={1.75} aria-hidden="true" />
              Terminal
            </button>
          )}
          <button
            type="button"
            aria-label={`Read through ${name}`}
            title="Read through its changes"
            onClick={() => readThrough({ path: worktree.path })}
          >
            <BookOpen size={12} strokeWidth={1.75} aria-hidden="true" />
            Read
          </button>
        </div>
      )}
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
              {column.changed > 0 ? plural(column.changed, 'changed file') : 'No changes'}
              <DiffStat added={column.added} removed={column.removed} binary={false} />
            </p>
            {base && worktree.branch !== base && (
              <p className="worktree-column-facts" title={`Commits ahead of and behind ${base}`}>
                <span className="worktree-column-counts">
                  ↑{column.ahead} ↓{column.behind}
                </span>
                {base}
              </p>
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
            <ul className="worktree-column-files">
              {listed.map(({ path, status }) => {
                const others = colliding.get(path)
                return (
                  <li key={path} className={others ? 'worktree-column-colliding' : undefined}>
                    {status ? <StatusBadge status={status} /> : <span className="worktree-column-committed" />}
                    <PathText path={path} />
                    {others && (
                      <span
                        className="worktree-column-warning"
                        role="img"
                        aria-label={`Collides with ${others.join(', ')}`}
                        title={`Collides with ${others.join(', ')}`}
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
        <button type="button" aria-label={label} title={label} onClick={() => act(task)}>
          <Icon size={12} strokeWidth={1.75} />
        </button>
      )}
      <span className="worktree-column-task-name" title={task.task.command}>
        {name}
      </span>
      {result && !running ? (
        <TaskResultMark result={result} when />
      ) : (
        <span className="worktree-column-result">{running ? 'Running' : 'Not run'}</span>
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
  const opened = selected && a >= 0 && b >= 0 ? cell(a, b) : null
  return (
    <section className="worktree-board-collisions" aria-label="Collisions">
      <h3 className="worktree-column-name">Collisions</h3>
      <ConflictGrid
        label="Collisions between worktrees, uncommitted work included"
        names={names}
        cell={cell}
        selected={opened ? [a, b] : null}
        onSelect={(x, y) => setSelected([names[x], names[y]])}
        opened={selected && opened && <OpenedPair names={selected} found={opened} clean="don’t collide." />}
      />
    </section>
  )
}

export default WorktreeBoard

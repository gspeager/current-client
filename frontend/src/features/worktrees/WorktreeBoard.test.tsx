import { act, fireEvent, render, screen, within } from '@testing-library/react'
import {
  BoardColumn,
  BoardInfo,
  ReadThroughProgress,
  ReadThroughService,
  WorktreeService,
  type BoardTask,
  type TaskResultInfo,
} from '@current-client-bindings/app'
import { ReadThroughContext } from '../../lib/readThrough'
import { nextRead } from '../../lib/useRepeatedRead'
import WorktreeBoard from './WorktreeBoard'

const column = (name: string, over: Partial<BoardColumn> = {}, worktree = {}) =>
  new BoardColumn({
    worktree: {
      path: `/work/${name}`,
      branch: `branch-${name}`,
      head: 'abcdef1234567',
      main: false,
      current: false,
      locked: false,
      missing: false,
      bare: false,
      ...worktree,
    },
    changed: over.files?.length ?? 0,
    files: [],
    ...over,
  })

const board = (over: Partial<BoardInfo> = {}) =>
  new BoardInfo({
    base: 'origin/main',
    columns: [column('main', {}, { main: true, current: true }), column('one'), column('two')],
    collisions: [],
    unchecked: [],
    ...over,
  })

const edits = (...paths: string[]) => paths.map((path) => ({ path, status: 'M' }))

const onOpenRepository = vi.fn()
const onOpenTerminal = vi.fn()
const onNewWorktree = vi.fn()
const readThrough = vi.fn()

const run = vi.fn()
const stop = vi.fn()

const open = async (info: BoardInfo, terminal = true) => {
  run.mockResolvedValue(undefined)
  vi.mocked(WorktreeService.Board).mockResolvedValue(info)
  render(
    <ReadThroughContext.Provider value={readThrough}>
      <WorktreeBoard
        repoPath="/work/main"
        onOpenRepository={onOpenRepository}
        onOpenTerminal={terminal ? onOpenTerminal : undefined}
        tasks={terminal ? { run, stop, error: null, ended: 0 } : undefined}
        onNewWorktree={onNewWorktree}
        onClose={() => {}}
      />
    </ReadThroughContext.Provider>,
  )
  await act(() => vi.advanceTimersByTimeAsync(0))
}
const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
const col = (name: string) => within(screen.getByRole('region', { name }))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('shows a column for each worktree, with what it has', async () => {
  await open(
    board({
      columns: [
        column('main', {}, { current: true }),
        column('one', {
          files: edits('a.ts', 'b.ts'),
          changed: 5,
          added: 4,
          removed: 2,
          ahead: 3,
          behind: 1,
          skipped: 2,
        }),
        column('two', {}, { branch: '', locked: true }),
        column('gone', {}, { missing: true }),
      ],
    }),
  )
  const one = screen.getByRole('region', { name: 'one' })
  expect(one).toHaveTextContent('5 changed files+4-2')
  expect(one).toHaveTextContent('3 more files')
  expect(one).toHaveTextContent('↑3 ↓1origin/main')
  expect(one).not.toHaveTextContent('Base branch')
  expect(one).toHaveTextContent('2 large untracked files not counted.')
  expect(screen.getByRole('region', { name: 'two' })).toHaveTextContent('detached abcdef1')
  expect(screen.getByRole('region', { name: 'two' })).toHaveTextContent('No changes')
  const gone = screen.getByRole('region', { name: 'gone' })
  expect(gone).toHaveTextContent('missing')
  expect(within(gone).queryByRole('button')).toBeNull()
})

it('updates a column as its files change', async () => {
  await open(board())
  expect(screen.getByRole('region', { name: 'one' })).toHaveTextContent('No changes')
  vi.mocked(WorktreeService.Board).mockResolvedValue(
    board({ columns: [column('main'), column('one', { files: edits('late.ts') })] }),
  )
  await after(1900)
  expect(WorktreeService.Board).toHaveBeenCalledTimes(1)
  await after(200)
  expect(screen.getByRole('region', { name: 'one' })).toHaveTextContent('late.ts')
  // A worktree that was removed is gone.
  expect(screen.queryByRole('region', { name: 'two' })).toBeNull()
})

it('reads nothing while it is out of view', async () => {
  await open(board())
  const visible = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await after(60_000)
  expect(WorktreeService.Board).toHaveBeenCalledTimes(1)
  visible.mockReturnValue('visible')
  act(() => void document.dispatchEvent(new Event('visibilitychange')))
  await after(0)
  expect(WorktreeService.Board).toHaveBeenCalledTimes(2)
})

it('keeps reading after a failure', async () => {
  await open(board())
  vi.mocked(WorktreeService.Board).mockRejectedValue(new Error('index locked'))
  await after(2100)
  expect(screen.getByText('index locked')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'one' })).toBeInTheDocument()
  vi.mocked(WorktreeService.Board).mockResolvedValue(board())
  await after(2100)
  expect(screen.queryByText('index locked')).toBeNull()
})

it('waits longer where reading takes longer', () => {
  expect(nextRead(5)).toBe(2000)
  expect(nextRead(900)).toBe(9000)
  expect(nextRead(60_000)).toBe(30_000)
})

it('marks what is running, unless there is no terminal', async () => {
  const running = board({ columns: [column('main'), column('one', { running: true })] })
  await open(running)
  expect(col('one').getByText('running')).toBeInTheDocument()
  expect(col('main').queryByText('running')).toBeNull()
})

it('leaves the terminal and the running mark out where there is none', async () => {
  await open(board({ columns: [column('main'), column('one', { running: true })] }), false)
  expect(screen.queryByText('running')).toBeNull()
  expect(screen.queryByRole('button', { name: /Terminal/ })).toBeNull()
  expect(col('one').getByRole('button', { name: 'Read through one' })).toBeInTheDocument()
})

it('marks a file that collides in each column, committed or not', async () => {
  await open(
    board({
      columns: [
        column('main', { files: edits('z.ts', 'a.ts') }),
        column('one', { files: edits('z.ts') }),
        column('two'),
      ],
      collisions: [
        { a: 0, b: 1, files: ['z.ts'] },
        { a: 0, b: 2, files: ['z.ts'] },
      ],
    }),
  )
  expect(col('main').getByRole('img', { name: 'Collides with one, two' })).toBeInTheDocument()
  expect(
    col('main')
      .getAllByRole('listitem')
      .map((li) => li.textContent),
  ).toEqual([expect.stringContaining('z.ts'), expect.stringContaining('a.ts')])
  expect(col('one').getByRole('img', { name: 'Collides with main' })).toBeInTheDocument()
  // Committed there, so it isn't one of its changed files.
  expect(screen.getByRole('region', { name: 'two' })).toHaveTextContent('No changes')
  const committed = col('two').getByRole('img', { name: 'Committed' })
  expect(committed.closest('li')).toHaveTextContent('z.ts')
  expect(committed.closest('li')).toContainElement(col('two').getByRole('img', { name: 'Collides with main' }))
  expect(col('one').queryByRole('img', { name: 'Committed' })).toBeNull()
})

it('opens a pair of the grid to its files', async () => {
  await open(board({ collisions: [{ a: 1, b: 2, files: ['x.ts'] }], unchecked: [[0, 1]] }))
  const pair = within(screen.getByRole('list', { name: 'Pairs that would conflict' })).getByRole('button')
  expect(pair).toHaveTextContent('one × two1 filex.ts')
  expect(pair).toHaveAttribute('aria-expanded', 'false')
  fireEvent.click(screen.getByRole('gridcell', { name: 'two and one, 1 file would conflict' }))
  expect(pair).toHaveAttribute('aria-expanded', 'true')
  fireEvent.click(screen.getByRole('gridcell', { name: 'main and two, no conflicts' }))
  expect(screen.getByRole('region', { name: 'Opened pair' })).toHaveTextContent('main and two don’t collide.')
  expect(screen.getByRole('gridcell', { name: 'main and one, not checked' })).toBeInTheDocument()
})

it('says why collisions are not predicted', async () => {
  await open(board({ unpredicted: 'partial' }))
  expect(screen.getByText(/Collisions aren’t predicted in a partial clone/)).toBeInTheDocument()
  expect(screen.queryByRole('grid')).toBeNull()
})

it('opens a worktree, its terminal and its review, and makes a new one', async () => {
  await open(board({ more: 3 }))
  expect(screen.getByText('3 more worktrees not shown.')).toBeInTheDocument()
  expect(col('main').queryByRole('button', { name: 'Open main' })).toBeNull()
  fireEvent.click(col('one').getByRole('button', { name: 'Open one' }))
  expect(onOpenRepository).toHaveBeenCalledWith('/work/one')
  fireEvent.click(col('one').getByRole('button', { name: 'Terminal in one' }))
  expect(onOpenTerminal).toHaveBeenCalledWith('/work/one')
  fireEvent.click(col('two').getByRole('button', { name: 'Read through two' }))
  expect(readThrough).toHaveBeenCalledWith({ path: '/work/two' })
  fireEvent.click(screen.getByRole('button', { name: 'New worktree' }))
  expect(onNewWorktree).toHaveBeenCalled()
})

it('lists as many files as the window has room for, and says how many more there are', async () => {
  const resized: (() => void)[] = []
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized.push(callback)
      }
      observe() {}
      disconnect() {}
    },
  )
  const many = Array.from({ length: 14 }, (_, i) => `f${i}.ts`)
  await open(board({ columns: [column('main', { files: edits(...many) }), column('one', { files: edits('a.ts') })] }))
  expect(col('main').getAllByRole('listitem')).toHaveLength(14)
  // Room for eight rows of 26px.
  vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(208)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 26))
  act(() => resized.forEach((callback) => callback()))
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  const files = col('main').getAllByRole('listitem')
  expect(files).toHaveLength(8)
  expect(files[6]).toHaveTextContent('f6.ts')
  expect(files[7]).toHaveTextContent('7 more files')
  expect(col('one').getAllByRole('listitem')).toHaveLength(1)
})

it('keeps the actions as icons with a name and a tooltip', async () => {
  await open(board())
  const terminal = col('one').getByRole('button', { name: 'Terminal in one' })
  expect(terminal).toHaveAttribute('title', 'Open a terminal here')
  expect(terminal).toHaveTextContent('')
  expect(terminal.closest('header')).toContainElement(col('one').getByRole('heading', { name: 'one' }))
  expect(
    col('one')
      .getAllByRole('button')
      .slice(0, 3)
      .map((button) => button.getAttribute('aria-label')),
  ).toEqual(['Read through one', 'Open one', 'Terminal in one'])
})

it('marks a running task', async () => {
  await open(withTasks)
  expect(col('busy').getByText('Running').querySelector('.ci-icon-running')).not.toBeNull()
  expect(col('never').getByText('Not run').querySelector('svg')).toBeNull()
})

it('names two folders of one name by their paths', async () => {
  await open(board({ columns: [column('one'), column('two', {}, { path: '/elsewhere/one' })] }))
  expect(screen.getByRole('region', { name: '/work/one' })).toBeInTheDocument()
  expect(screen.getByRole('region', { name: '/elsewhere/one' })).toBeInTheDocument()
})

it('shows why a worktree could not be read, beside the others', async () => {
  await open(board({ columns: [column('main'), column('one', { problem: 'index file corrupt' })] }))
  expect(col('one').getByText('index file corrupt')).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'main' })).toHaveTextContent('No changes')
})

const task = (
  state: string | null,
  over: Partial<BoardTask> = {},
  result: Partial<TaskResultInfo> = {},
): BoardTask => ({
  task: {
    id: 'make:test',
    source: 'Makefile',
    name: 'test',
    command: 'make test',
    file: 'Makefile',
    note: '',
    approved: true,
    fingerprint: 'seen',
    custom: false,
  },
  running: false,
  result: state
    ? {
        passed: true,
        at: new Date(Date.now() - 12 * 60_000).toISOString(),
        durationMs: 900,
        state,
        changed: [],
        ...result,
      }
    : null,
  ...over,
})

const withTasks = board({
  columns: [
    column('now', { tasks: [task('current')] }),
    column('old', { tasks: [task('outdated', {}, { passed: false })] }),
    column('moved', { tasks: [task('changed', {}, { changed: ['a.out', 'b.out', 'c.out', 'd.out'] })] }),
    column('unsure', { tasks: [task('unknown')] }),
    column('never', { tasks: [task(null)] }),
    column('busy', { tasks: [task('current', { running: true })] }),
  ],
})

it('says whether a result is on the code as it is', async () => {
  await open(withTasks)
  expect(screen.getByRole('region', { name: 'now' })).toHaveTextContent(/testPassed · 12m$/)
  expect(col('now').getByTitle(/^Passed 12m ago, on this code\. Compared by every file/)).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'old' })).toHaveTextContent('testFailed · 12m · out of date')
  expect(screen.getByRole('region', { name: 'moved' })).toHaveTextContent('Passed · 12m · files changed while it ran')
  expect(col('moved').getByTitle(/\. Changed while it ran: a.out, b.out, c.out and 1 more\./)).toBeInTheDocument()
  expect(screen.getByRole('region', { name: 'unsure' })).toHaveTextContent('Passed · 12m · may be out of date')
  expect(screen.getByRole('region', { name: 'never' })).toHaveTextContent('testNot run')
  expect(screen.getByRole('region', { name: 'busy' })).toHaveTextContent('testRunning')
})

it('runs and stops a task in its own worktree, and reads the board again', async () => {
  await open(withTasks)
  fireEvent.click(screen.getByRole('button', { name: 'Run test in old' }))
  expect(run).toHaveBeenCalledWith(expect.objectContaining({ id: 'make:test' }), '/work/old')
  await after(0)
  expect(WorktreeService.Board).toHaveBeenCalledTimes(2)
  fireEvent.click(screen.getByRole('button', { name: 'Stop test in busy' }))
  expect(stop).toHaveBeenCalledWith('make:test', '/work/busy')
})

it('reads the board again when a run ends', async () => {
  vi.mocked(WorktreeService.Board).mockResolvedValue(withTasks)
  const view = (ended: number) => (
    <WorktreeBoard
      repoPath="/work/main"
      onOpenRepository={onOpenRepository}
      tasks={{ run, stop, error: null, ended }}
      onNewWorktree={onNewWorktree}
      onClose={() => {}}
    />
  )
  const { rerender } = render(view(0))
  await after(0)
  rerender(view(1))
  await after(0)
  expect(WorktreeService.Board).toHaveBeenCalledTimes(2)
})

it('shows results that exist where nothing can be run', async () => {
  await open(withTasks, false)
  expect(screen.getByRole('region', { name: 'now' })).toHaveTextContent('Passed · 12m')
  expect(screen.queryByRole('button', { name: /^(Run|Stop) test/ })).toBeNull()
})

it('leaves ahead and behind off the column of the branch they are counted from', async () => {
  await open(board({ base: 'branch-main' }))
  expect(screen.getByRole('region', { name: 'main' })).not.toHaveTextContent('↑')
  expect(screen.getByRole('region', { name: 'main' })).toHaveTextContent('Base branch')
  expect(screen.getByRole('region', { name: 'one' })).toHaveTextContent('↑0 ↓0branch-main')
})

it('says a collision in a tooltip, and totals the grid', async () => {
  await open(board({ collisions: [{ a: 1, b: 2, files: ['x.ts'] }] }))
  expect(col('one').getByTitle('Collides with two')).toBeInTheDocument()
  expect(screen.getByText('1 of 3 pairs would conflict')).toBeInTheDocument()
})

it('says what would conflict with the base, and marks those files', async () => {
  await open(board({ columns: [column('main'), column('one', { baseConflicts: ['src/a.ts'], ahead: 1 })] }))
  expect(col('one').getByText('Would conflict with origin/main in 1 file')).toBeInTheDocument()
  expect(col('one').getByRole('img', { name: 'Collides with origin/main' })).toBeInTheDocument()
  expect(col('main').queryByText(/Would conflict/)).not.toBeInTheDocument()
})

it('says how much of each worktree has been read, and opens its Read through', async () => {
  vi.mocked(ReadThroughService.Progress).mockImplementation(
    (_repo, request) =>
      Promise.resolve(
        new ReadThroughProgress(
          request.path === '/work/one'
            ? { target: 'main', committed: true, files: 4, read: 1, again: 2 }
            : request.path === '/work/main'
              ? { target: 'origin/branch-main', files: 2 }
              : { files: 0 },
        ),
      ) as never,
  )
  await open(board())
  const reading = col('one').getByRole('button', { name: '1 of 4 files read · 2 changed again' })
  expect(col('two').queryByText(/ read/)).not.toBeInTheDocument()
  expect(col('main').queryByText(/ read/)).not.toBeInTheDocument()
  fireEvent.click(reading)
  expect(readThrough).toHaveBeenCalledWith({ path: '/work/one' })
})

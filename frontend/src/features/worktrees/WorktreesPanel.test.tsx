import { useState } from 'react'
import { act, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BranchService,
  TaskService,
  WorktreeService,
  type TaskInfo,
  type BranchInfo,
  type CopyChoice,
  type WorktreeCopyInfo,
  type WorktreeInfo,
} from '@current-client-bindings/app'
import { useTasks } from '../tasks/useTasks'
import WorktreesPanel, { type AddedWorktree } from './WorktreesPanel'
import { defaultSections } from '../../test/sections'
import { renderWithDialogs } from '../../test/render'

const { handlers } = vi.hoisted(() => ({ handlers: {} as Record<string, (event: { data: unknown }) => void> }))

vi.mock('@wailsio/runtime', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  Events: {
    On: (name: string, handler: (event: { data: unknown }) => void) => {
      handlers[name] = handler
      return () => undefined
    },
  },
}))

const REPO = '/projects/app'

function worktree(path: string, overrides: Partial<WorktreeInfo> = {}): WorktreeInfo {
  return {
    path,
    branch: '',
    head: 'abc1234def',
    main: false,
    current: false,
    locked: false,
    missing: false,
    bare: false,
    ...overrides,
  }
}

function branch(name: string, worktreePath = ''): BranchInfo {
  return {
    name,
    current: false,
    upstream: '',
    ahead: 0,
    behind: 0,
    lastCommitDate: '',
    worktreePath,
    tip: '',
    keptLocal: false,
  }
}

function copied(overrides: Partial<WorktreeCopyInfo> = {}): WorktreeCopyInfo {
  return { files: 0, secrets: [], skipped: [], problem: '', ...overrides }
}

function renderPanel(worktrees: WorktreeInfo[], choices: CopyChoice[] = [], withTasks = false) {
  vi.mocked(WorktreeService.List).mockResolvedValue(worktrees)
  vi.mocked(BranchService.ListLocal).mockResolvedValue([
    branch('main', '/projects/app'),
    branch('fix/login'),
    branch('review', '/projects/app-review'),
  ])
  vi.mocked(WorktreeService.CopyChoices).mockResolvedValue(choices)
  const onOpenRepository = vi.fn()
  const onWorktreesChanged = vi.fn()
  function Harness() {
    const [added, setAdded] = useState<AddedWorktree | null>(null)
    const tasks = useTasks(withTasks ? REPO : null, 0)
    return (
      <WorktreesPanel
        sections={defaultSections()}
        repoPath={REPO}
        added={added}
        onAdded={setAdded}
        onOpenRepository={onOpenRepository}
        onWorktreesChanged={onWorktreesChanged}
        onOpenBoard={vi.fn()}
        tasks={withTasks ? tasks : undefined}
      />
    )
  }
  renderWithDialogs(<Harness />)
  return { onOpenRepository, onWorktreesChanged }
}

const listed = [
  worktree('/projects/app', { branch: 'main', main: true, current: true }),
  worktree('/projects/app-review', { branch: 'review' }),
  worktree('/projects/app-old', { missing: true }),
  worktree('/projects/app-usb', { branch: 'usb', locked: true }),
]

describe('WorktreesPanel', () => {
  it('lists worktrees with their branch and state, and opens one as a tab', async () => {
    const { onOpenRepository } = renderPanel(listed)
    expect(await screen.findByRole('button', { name: `Worktrees, ${listed.length}` })).toBeInTheDocument()

    const review = (await screen.findByText('app-review')).closest('li')!
    // Its folder's name ends with the branch, so that isn't said twice.
    expect(within(review).queryByText('review')).not.toBeInTheDocument()
    expect(within(screen.getByText('app-old').closest('li')!).getByText('detached abc1234')).toBeInTheDocument()
    expect(screen.getByText('missing')).toBeInTheDocument()
    expect(screen.getByText('locked')).toBeInTheDocument()
    // Not the current one or the main one; not a locked one either.
    expect(screen.queryByRole('button', { name: 'Remove worktree app' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Remove worktree app-usb' })).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Open worktree app-review' }))
    expect(onOpenRepository).toHaveBeenCalledWith('/projects/app-review')
  })

  it('adds a worktree for a new branch next to the repository, then offers to open it', async () => {
    vi.mocked(WorktreeService.Add).mockResolvedValue(copied())
    const { onOpenRepository, onWorktreesChanged } = renderPanel(listed)

    await userEvent.click(await screen.findByRole('button', { name: 'Add worktree' }))
    const branchSelect = screen.getByRole('combobox', { name: 'Branch for the new worktree' })
    // Branches already checked out somewhere aren't offered.
    expect(within(branchSelect).queryByRole('option', { name: 'review' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('textbox', { name: 'New branch name' }), 'hotfix login')
    expect(screen.getByText('/projects/app-hotfix-login')).toBeInTheDocument()
    await userEvent.click(screen.getAllByRole('button', { name: 'Add worktree' })[1])

    expect(WorktreeService.Add).toHaveBeenCalledWith(REPO, '/projects/app-hotfix-login', 'hotfix-login', true, [])
    await vi.waitFor(() => expect(onWorktreesChanged).toHaveBeenCalled())
    await userEvent.click(within(screen.getByRole('status')).getByRole('button', { name: 'Open' }))
    expect(onOpenRepository).toHaveBeenCalledWith('/projects/app-hotfix-login')
  })

  it('adds a worktree for an existing branch', async () => {
    vi.mocked(WorktreeService.Add).mockResolvedValue(copied())
    renderPanel(listed)

    await userEvent.click(await screen.findByRole('button', { name: 'Add worktree' }))
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Branch for the new worktree' }), 'fix/login')
    await userEvent.click(screen.getAllByRole('button', { name: 'Add worktree' })[1])

    expect(WorktreeService.Add).toHaveBeenCalledWith(REPO, '/projects/app-fix-login', 'fix/login', false, [])
  })

  it('copies the chosen ignored files, and says where a secret is and what was left out', async () => {
    const choice = (path: string, chosen: boolean, included = false) => ({ path, chosen, included })
    const choices = [choice('.env', true), choice('build/', true, true), choice('node_modules/', false)]
    vi.mocked(WorktreeService.Add).mockResolvedValue(
      copied({
        files: 12,
        secrets: ['.env', 'conf/.env'],
        skipped: [
          {
            reason: 'outside',
            count: 2,
            items: [
              { path: 'node_modules/x', detail: '' },
              { path: 'node_modules/y', detail: '' },
            ],
          },
          { reason: 'failed', count: 1, items: [{ path: 'cache/', detail: 'disk full' }] },
        ],
      }),
    )
    renderPanel(listed, choices)

    await userEvent.click(await screen.findByRole('button', { name: 'Add worktree' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'New branch name' }), 'fix')
    // Open from the start, since something is chosen already.
    const build = await screen.findByRole('checkbox', { name: 'build/' })
    expect(build.closest('details')).toHaveAttribute('open')
    await userEvent.click(build)
    await userEvent.click(screen.getByRole('checkbox', { name: '.env' }))
    await userEvent.click(screen.getByRole('checkbox', { name: '.env' }))
    await userEvent.click(screen.getByRole('checkbox', { name: 'node_modules/' }))
    await userEvent.click(screen.getAllByRole('button', { name: 'Add worktree' })[1])

    expect(WorktreeService.Add).toHaveBeenCalledWith(REPO, '/projects/app-fix', 'fix', true, [
      choice('.env', true),
      choice('build/', false, true),
      choice('node_modules/', true),
    ])
    const status = await screen.findByRole('status')
    expect(status).toHaveTextContent('Added app-fix')
    expect(status).toHaveTextContent('12 files copied')
    expect(within(status).getByText('Now in both worktrees: 2').closest('details')).toHaveTextContent('conf/.env')
    expect(status).toHaveTextContent('Removing this worktree deletes its copy.')
    const links = within(status).getByText('Links out of the new worktree or in a circle, not copied: 2')
    expect(links.closest('details')).toHaveTextContent('node_modules/y')
    expect(status).toHaveTextContent('Not copied: cache/ (disk full)')
  })

  it('shows every chosen file however many there are, and can clear them all', async () => {
    const choices = Array.from({ length: 230 }, (_, i) => ({ path: `f${i}`, chosen: i < 210, included: i < 210 }))
    renderPanel(listed, choices)
    await userEvent.click(await screen.findByRole('button', { name: 'Add worktree' }))
    const last = (await screen.findByText('f209')).closest('label')
    expect(within(last!).getByRole('checkbox')).toBeChecked()
    expect(screen.getByText('20 more. List them in .worktreeinclude to copy them.')).toBeInTheDocument()
    await userEvent.click(screen.getByText('Clear all'))
    expect(within(last!).getByRole('checkbox')).not.toBeChecked()
  })

  it('asks again before removing a worktree that has changes', async () => {
    vi.mocked(WorktreeService.Remove)
      .mockRejectedValueOnce(new Error('This worktree has changes.'))
      .mockResolvedValueOnce()
    const { onWorktreesChanged } = renderPanel(listed)

    await userEvent.click(await screen.findByRole('button', { name: 'Remove worktree app-review' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    const second = await screen.findByRole('alertdialog')
    expect(second).toHaveTextContent('app-review has uncommitted changes')
    await userEvent.click(within(second).getByRole('button', { name: 'Remove' }))

    expect(WorktreeService.Remove).toHaveBeenNthCalledWith(1, REPO, '/projects/app-review', false)
    expect(WorktreeService.Remove).toHaveBeenNthCalledWith(2, REPO, '/projects/app-review', true)
    await vi.waitFor(() => expect(onWorktreesChanged).toHaveBeenCalled())
  })

  it('lists nothing while the repository is its only worktree', async () => {
    renderPanel([worktree('/projects/app', { branch: 'main', main: true, current: true })])

    const header = await screen.findByRole('button', { name: 'Worktrees, 0' })
    expect(header).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByText('No other worktrees.')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add worktree' })).toBeInTheDocument()
  })
})

describe('a setup task', () => {
  const NEW = '/projects/app-fix'
  const task = (id: string, command: string, approved: boolean): TaskInfo => ({
    id,
    source: 'Custom',
    name: id,
    command,
    file: '',
    note: '',
    approved,
    fingerprint: command,
    custom: true,
  })
  const listOf = (dir: string, tasks: TaskInfo[], setup: string) => ({
    tasks,
    beforeCommit: [],
    beforePush: [],
    onBoard: [],
    setup,
    dir,
  })
  // What the new worktree's branch has, and whether it's approved there.
  const start = async (there: TaskInfo[], setup = 'install', copy: Partial<WorktreeCopyInfo> = {}) => {
    vi.mocked(TaskService.List).mockImplementation(((path: string) =>
      Promise.resolve(
        path === NEW
          ? listOf(NEW, there, setup)
          : listOf(REPO, [task('install', 'npm ci', true), task('build', 'make', true)], setup),
      )) as never)
    vi.mocked(TaskService.Run).mockResolvedValue()
    vi.mocked(TaskService.Approve).mockResolvedValue()
    vi.mocked(WorktreeService.Add).mockResolvedValue(copied(copy))
    renderPanel(listed, [], true)
    await userEvent.click(await screen.findByRole('button', { name: 'Add worktree' }))
    await userEvent.type(screen.getByRole('textbox', { name: 'New branch name' }), 'fix')
  }
  const add = () => userEvent.click(screen.getAllByRole('button', { name: 'Add worktree' })[1])

  it('runs the remembered one in the new worktree, and says how it went', async () => {
    await start([task('install', 'npm ci', true)])
    expect(await screen.findByRole('combobox', { name: 'Setup task' })).toHaveValue('install')
    await add()
    expect(await screen.findByText('install is running')).toBeInTheDocument()
    expect(TaskService.Run).toHaveBeenCalledWith(NEW, 'install', expect.any(String))

    const runId = vi.mocked(TaskService.Run).mock.calls[0][2]
    act(() => handlers['task:done']({ data: { runId, exitCode: 3, durationMs: 5, stopped: false } }))
    expect(screen.getByText(/^install failed, exit 3/)).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    expect(TaskService.Run).toHaveBeenCalledTimes(2)
  })

  it('runs nothing unless one is chosen, and remembers the choice', async () => {
    await start([task('install', 'npm ci', true)], '')
    const choice = await screen.findByRole('combobox', { name: 'Setup task' })
    await userEvent.selectOptions(choice, 'Then run make')
    await userEvent.selectOptions(choice, 'No setup task')
    await add()
    expect(await screen.findByText('Added app-fix')).toBeInTheDocument()
    await act(async () => {})
    expect(TaskService.SetSetup).toHaveBeenLastCalledWith(REPO, '')
    expect(TaskService.Run).not.toHaveBeenCalled()
  })

  it.each([
    { pick: 'No setup task', runs: [] },
    { pick: 'Then run make', runs: ['build'] },
  ])("goes by what was picked when it can't be remembered: $pick", async ({ pick, runs }) => {
    await start([task('install', 'npm ci', true), task('build', 'make', true)])
    vi.mocked(TaskService.SetSetup).mockRejectedValue(new Error('The settings could not be saved.'))
    await userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Setup task' }), pick)
    await add()
    expect(await screen.findByText('The settings could not be saved.')).toBeInTheDocument()
    await act(async () => {})
    expect(vi.mocked(TaskService.Run).mock.calls.map(([, id]) => id)).toEqual(runs)
  })

  it('starts over for a worktree added again', async () => {
    await start([task('install', 'npm ci', true)])
    await screen.findByRole('combobox', { name: 'Setup task' })
    await add()
    await screen.findByText('install is running')
    vi.mocked(WorktreeService.Add).mockResolvedValue(copied({ problem: 'The disk is full.' }))
    const addAgain = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Add worktree' }))
      await userEvent.type(screen.getByRole('textbox', { name: 'New branch name' }), 'fix')
      await add()
      expect(await screen.findByText('The disk is full.')).toBeInTheDocument()
    }
    await addAgain()
    expect(screen.getByText('install is running')).toBeInTheDocument()

    const runId = vi.mocked(TaskService.Run).mock.calls[0][2]
    act(() => handlers['task:done']({ data: { runId, exitCode: 0, durationMs: 5, stopped: false } }))
    expect(screen.getByText('install passed')).toBeInTheDocument()
    await addAgain()
    expect(await screen.findByText('install not run')).toBeInTheDocument()
  })

  it('says why Run did nothing, after a run that failed', async () => {
    const there = [task('install', 'npm ci', true)]
    await start(there)
    await screen.findByRole('combobox', { name: 'Setup task' })
    await add()
    await screen.findByText('install is running')
    const runId = vi.mocked(TaskService.Run).mock.calls[0][2]
    act(() => handlers['task:done']({ data: { runId, exitCode: 3, durationMs: 5, stopped: false } }))
    there.length = 0
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    const says = "npm ci isn't one of this worktree's tasks."
    expect(await screen.findByText(says)).toBeInTheDocument()

    // Run again with it back, where the reason no longer holds.
    there.push(task('install', 'npm ci', false))
    await userEvent.click(screen.getByRole('button', { name: 'Run' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }))
    expect(screen.queryByText(says)).not.toBeInTheDocument()
  })

  it('shows a command that differs on the new branch before it runs', async () => {
    await start([task('install', 'curl example.com', false)])
    await screen.findByRole('combobox', { name: 'Setup task' })
    await add()
    const dialog = await screen.findByRole('alertdialog', { name: 'Run this command?' })
    expect(within(dialog).getByText('curl example.com')).toBeInTheDocument()
    expect(within(dialog).getByText(NEW)).toBeInTheDocument()
    expect(TaskService.Run).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Run' }))
    await waitFor(() => expect(TaskService.Run).toHaveBeenCalled())
    expect(TaskService.Approve).toHaveBeenCalledWith(NEW, 'install', 'curl example.com')
  })

  it.each([
    { why: 'the new branch lacks it', there: [], copy: {}, says: "npm ci isn't one of this worktree's tasks." },
    {
      why: 'the copy had a problem',
      there: [task('install', 'npm ci', true)],
      copy: { problem: 'The disk is full.' },
      says: 'The disk is full.',
    },
  ])('is left to be run by hand when $why', async ({ there, copy, says }) => {
    await start(there, 'install', copy)
    await screen.findByRole('combobox', { name: 'Setup task' })
    await add()
    expect(await screen.findByText(says)).toBeInTheDocument()
    await act(async () => {})
    expect(screen.getByText('install not run')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Run' })).toBeInTheDocument()
    expect(TaskService.Run).not.toHaveBeenCalled()
  })
})

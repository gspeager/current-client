import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BoardInfo,
  BranchService,
  ChangeStructureInfo,
  ExploreService,
  ReadThroughConflicts,
  ReadThroughFile,
  ReadThroughInfo,
  ReadThroughProgress,
  ReadThroughService,
  ReadThroughStanding,
  RiskReportInfo,
  TagService,
  WorktreeService,
  type BranchInfo,
} from '@current-client-bindings/app'
import { Report } from '@current-client-bindings/core/moved'
import HandoffView, { type HandoffRequest } from './HandoffView'

const info = (over: Partial<ReadThroughInfo> = {}) =>
  new ReadThroughInfo({
    key: 'refs/heads/feat',
    name: 'feat',
    path: '/repo',
    target: 'origin/develop',
    base: 'base',
    head: 'head',
    files: [
      new ReadThroughFile({ path: 'src/a.ts', status: 'M', added: 2, removed: 1, read: true }),
      new ReadThroughFile({ path: 'src/b.ts', status: 'A', added: 5 }),
    ],
    ...over,
  })

const view = (request: HandoffRequest | null = null) => (
  <HandoffView
    repoPath="/repo"
    active
    currentBranch="feat"
    repoVersion={0}
    workingVersion={0}
    conventional={false}
    request={request}
    onOpenWorkingFile={vi.fn()}
    onNotesChanged={vi.fn()}
    board={{ onOpenRepository: vi.fn(), onNewWorktree: vi.fn() }}
  />
)

beforeEach(() => {
  vi.mocked(BranchService.ListLocal).mockResolvedValue([{ name: 'feat' }, { name: 'other' }] as BranchInfo[])
  vi.mocked(BranchService.ListRemote).mockResolvedValue(['origin/develop'])
  vi.mocked(TagService.ListTags).mockResolvedValue([])
  vi.mocked(WorktreeService.List).mockResolvedValue([])
  vi.mocked(WorktreeService.Board).mockResolvedValue(new BoardInfo({ columns: [], collisions: [], unchecked: [] }))
  vi.mocked(ReadThroughService.Open).mockResolvedValue(info())
  vi.mocked(ReadThroughService.Notes).mockResolvedValue([])
  vi.mocked(ReadThroughService.Progress).mockResolvedValue(new ReadThroughProgress({ checkedOut: false }))
  vi.mocked(ReadThroughService.Standing).mockResolvedValue(new ReadThroughStanding({ ahead: 3, behind: 1 }))
  vi.mocked(ReadThroughService.Findings).mockResolvedValue(
    new RiskReportInfo({
      findings: [{ rule: 'skipped-tests', path: 'src/a.ts', line: 1, message: 'Test skipped', oldLine: 0 }],
      leftOut: {},
    }),
  )
  vi.mocked(ReadThroughService.Conflicts).mockResolvedValue(
    new ReadThroughConflicts({ supported: true, target: ['src/a.ts'], branches: [] }),
  )
  vi.mocked(ReadThroughService.Rework).mockResolvedValue({
    written: 100,
    rewritten: 4,
    commits: [{ sha: 'abc1234def', subject: 'Add b', written: 100, rewritten: 4 }],
    files: [],
  } as never)
  vi.mocked(ReadThroughService.Moves).mockResolvedValue(new Report({ moved: 412, changed: 3, blocks: [] }))
  vi.mocked(ExploreService.Files).mockResolvedValue([])
  vi.mocked(ReadThroughService.Structure).mockResolvedValue(
    new ChangeStructureInfo({
      areas: [{ path: 'src/', state: '', files: [], added: 7, removed: 1 }],
      readFirst: [{ path: 'src/', folder: true, why: 'used', count: 2 }],
      read: true,
    }),
  )
})

const panel = (name: string) => screen.findByRole('region', { name }).then((el) => within(el))
const check = async (label: string) =>
  (await panel('Checks')).findByText(label, { selector: '.handoff-check-label' }).then((el) => el.parentElement!)

it('sums up where the current branch stands, where it changed, how it was built and its checks', async () => {
  render(view())
  expect(await screen.findByText('↑3 ↓1', { selector: '.handoff-standing' })).toBeInTheDocument()
  expect(await screen.findByText('2 files changed')).toBeInTheDocument()
  expect(await screen.findByText(/3 commits ahead, 1 behind/)).toHaveTextContent('1 behind origin/develop')
  expect(await screen.findByText(/ · 412 lines moved, 3 changed$/)).toBeInTheDocument()
  expect(await screen.findByRole('button', { name: '1 of 2 files read' })).toBeInTheDocument()
  const where = await panel('Where it changed')
  expect(await where.findByText('0/0 read')).toBeInTheDocument()
  expect(where.getByText(/^Read/, { selector: 'p' })).toHaveTextContent('Read src/ first')
  expect(
    await (await panel('How it was built')).findByRole('img', { name: '1 commit, oldest first' }),
  ).toBeInTheDocument()
  expect(await check('Merge')).toHaveTextContent('1 file would conflict with origin/develop')
  expect(await check('Worth a second look')).toHaveTextContent('1 place to checktests skipped: 1')
  expect(screen.queryByText('Uncommitted', { selector: '.handoff-check-label' })).not.toBeInTheDocument()
  expect(vi.mocked(ReadThroughService.Open).mock.calls[0][1]).toMatchObject({
    ref: 'refs/heads/feat',
    uncommitted: true,
  })
})

it('opens Files from how much is read', async () => {
  render(view())
  await userEvent.click(await screen.findByRole('button', { name: '1 of 2 files read' }))
  const files = await screen.findByRole('region', { name: 'Read through' })
  expect(await within(files).findByRole('button', { name: 'Overview' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(within(files).getByRole('button', { name: 'Refresh' }).closest('.read-through-toolbar')).not.toBeNull()
  expect(files.querySelector('.modal-in-place-header')).toBeNull()
  const views = within(screen.getByRole('navigation', { name: 'Handoff views' }))
  expect(views.getByRole('button', { current: 'page' })).toHaveTextContent('Files')
})

it('shows only what is uncommitted, against the last commit, where the branch is checked out', async () => {
  vi.mocked(ReadThroughService.Progress).mockResolvedValue(new ReadThroughProgress({ checkedOut: true, files: 1 }))
  render(view())
  await userEvent.click(await check('Uncommitted'))
  expect(await screen.findByText('since the last commit')).toBeInTheDocument()
  expect(screen.queryByRole('combobox', { name: 'Compare with' })).not.toBeInTheDocument()
  const opened = () => vi.mocked(ReadThroughService.Open).mock.lastCall![1]
  const last = opened()
  expect(last).toMatchObject({ ref: 'refs/heads/feat', target: 'refs/heads/feat', uncommitted: true })
  await userEvent.click(screen.getByRole('button', { name: 'Committed' }))
  expect(opened()).toMatchObject({ target: '', uncommitted: false })
})

it('opens what a Read through elsewhere asked for, in place', async () => {
  vi.mocked(ReadThroughService.Open).mockResolvedValue(info({ key: 'refs/heads/other', name: 'other' }))
  render(view({ opening: { ref: 'refs/heads/other' }, view: 'files', count: 1 }))
  expect(await screen.findByRole('region', { name: 'Read through' })).toBeInTheDocument()
  expect(screen.getByRole('combobox', { name: 'Branch' })).toHaveValue('refs/heads/other')
  expect(vi.mocked(ReadThroughService.Open).mock.calls.every(([, request]) => request.ref === 'refs/heads/other')).toBe(
    true,
  )
})

it('keeps Refresh in place when there is no list, such as after an error', async () => {
  vi.mocked(ReadThroughService.Open).mockRejectedValue(new Error('git failed'))
  render(view({ view: 'files', count: 1 }))
  const files = await screen.findByRole('region', { name: 'Read through' })
  expect(await within(files).findByText(/git failed/)).toBeInTheDocument()
  expect(within(files).getByRole('button', { name: 'Refresh' })).toBeInTheDocument()
})

it('shows the worktree board in place, not as a dialog', async () => {
  render(view({ view: 'worktrees', count: 1 }))
  expect(await screen.findByRole('region', { name: 'Worktree board' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

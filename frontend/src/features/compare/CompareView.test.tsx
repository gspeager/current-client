import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BoardInfo,
  BranchService,
  ChangeStructureInfo,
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
import CompareView, { type CompareRequest } from './CompareView'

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

const view = (request: CompareRequest | null = null) => (
  <CompareView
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
    commits: [],
    files: [],
  } as never)
  vi.mocked(ReadThroughService.Structure).mockResolvedValue(
    new ChangeStructureInfo({
      areas: [{ path: 'src/', state: '', files: [], added: 7, removed: 1 }],
      readFirst: [{ path: 'src/', folder: true, why: 'used', count: 2 }],
      read: true,
    }),
  )
})

const tile = (label: string) =>
  screen.findByText(label, { selector: '.compare-tile-label' }).then((el) => el.parentElement!)

it('says where the current branch stands against its target, a tile for each thing', async () => {
  render(view())
  expect(await screen.findByText('↑3 ↓1', { selector: '.compare-standing' })).toBeInTheDocument()
  expect(await tile('Read')).toHaveTextContent('1 of 2 files')
  expect(await tile('Merge')).toHaveTextContent('1 file would conflictWith origin/develop')
  expect(await tile('Worth a second look')).toHaveTextContent('1tests skipped 1')
  expect(await tile('Rewritten')).toHaveTextContent('4 lines4% of what was written')
  expect(await tile('Structure')).toHaveTextContent('Read src/ first')
  expect(screen.queryByText('Uncommitted', { selector: '.compare-tile-label' })).not.toBeInTheDocument()
  expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument()
  expect(vi.mocked(ReadThroughService.Open).mock.calls[0][1]).toMatchObject({
    ref: 'refs/heads/feat',
    uncommitted: true,
  })
})

it('opens the view a tile is about', async () => {
  render(view())
  await userEvent.click(await tile('Read'))
  const files = await screen.findByRole('region', { name: 'Read through' })
  expect(await within(files).findByRole('button', { name: 'Overview' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('shows only what is uncommitted, against the last commit, where the branch is checked out', async () => {
  vi.mocked(ReadThroughService.Progress).mockResolvedValue(new ReadThroughProgress({ checkedOut: true, files: 1 }))
  render(view())
  await userEvent.click(await tile('Uncommitted'))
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

it('shows the worktree board in place, not as a dialog', async () => {
  render(view({ view: 'worktrees', count: 1 }))
  expect(await screen.findByRole('region', { name: 'Worktree board' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

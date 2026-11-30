import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BoardInfo,
  BranchService,
  ChangeStructureInfo,
  ReadThroughConflicts,
  ReadThroughFile,
  ReadThroughInfo,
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
  vi.mocked(ReadThroughService.Rework).mockResolvedValue({ written: 100, rewritten: 4, commits: [], files: [] } as never)
  vi.mocked(ReadThroughService.Structure).mockResolvedValue(
    new ChangeStructureInfo({
      areas: [{ path: 'src/', state: '', files: [], added: 7, removed: 1 }],
      readFirst: [{ path: 'src/', folder: true, why: 'used', count: 2 }],
      read: true,
    }),
  )
})

it('says where the current branch stands against its target', async () => {
  render(view())
  expect(await screen.findByText('↑3 ↓1')).toBeInTheDocument()
  expect(await screen.findByText('2 files changed · 1 read')).toBeInTheDocument()
  expect(await screen.findByText('Would conflict with origin/develop in 1 file')).toBeInTheDocument()
  expect(await screen.findByText(/1 thing worth a second look: tests skipped 1/)).toBeInTheDocument()
  expect(await screen.findByText(/4 lines rewritten along the way, 4%/)).toBeInTheDocument()
  expect(await screen.findByText(/Touches 1 folder, read/)).toHaveTextContent('read src/ first')
  expect(vi.mocked(ReadThroughService.Open).mock.calls[0][1]).toMatchObject({ ref: 'refs/heads/feat', uncommitted: true })
})

it('opens the view a line is about', async () => {
  render(view())
  await userEvent.click(await screen.findByRole('button', { name: /2 files changed/ }))
  const files = await screen.findByRole('region', { name: 'Read through' })
  expect(await within(files).findByRole('button', { name: 'Overview' })).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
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

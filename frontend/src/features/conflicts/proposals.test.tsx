import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConflictService, type ConflictProposalsInfo } from '@current-client-bindings/app'
import { REPO } from '../../test/factories'
import { renderWithDialogs } from '../../test/render'
import { setConflictDraft } from './drafts'
import ProposalsDialog from './ProposalsDialog'
import ProposalsStrip from './ProposalsStrip'

const proposal = (part: number, number: number, reason = 'The sides differ only in whitespace') => ({
  part,
  number,
  reason,
  ours: `ours ${part}\n`,
  theirs: `theirs ${part}\n`,
})
const PROPOSALS: ConflictProposalsInfo = {
  conflicts: 6,
  undoable: 0,
  files: [
    { path: 'a.ts', version: 'v1', conflicts: 3, proposals: [proposal(1, 1), proposal(5, 3)] },
    { path: 'b.ts', version: 'v2', conflicts: 1, proposals: [proposal(0, 1)] },
  ],
}

beforeEach(() => {
  setConflictDraft(REPO, 'b.ts', null)
  vi.mocked(ConflictService.GetConflictSides).mockResolvedValue({ ours: 'main', theirs: 'feature' })
  vi.mocked(ConflictService.GetProposals).mockResolvedValue(PROPOSALS)
  vi.mocked(ConflictService.AcceptProposals).mockResolvedValue()
})

describe('conflicts that need no decision', () => {
  const dialog = () => {
    const props = { onAccepted: vi.fn(), onClose: vi.fn() }
    renderWithDialogs(<ProposalsDialog repoPath={REPO} paths={['a.ts', 'b.ts', 'c.ts']} {...props} />)
    return props
  }

  it('shows each with its reason and both sides, and accepts the ones left ticked', async () => {
    const { onAccepted, onClose } = dialog()
    const file = await screen.findByRole('region', { name: 'a.ts' })
    expect(within(file).getAllByRole('group', { name: 'feature' })[1]).toHaveTextContent('theirs 5')
    await userEvent.click(
      within(file).getByRole('checkbox', { name: 'Conflict 1 of 3: The sides differ only in whitespace' }),
    )
    await userEvent.click(screen.getByRole('button', { name: 'Accept 2' }))
    expect(ConflictService.AcceptProposals).toHaveBeenCalledWith(REPO, [
      { path: 'a.ts', version: 'v1', parts: [5] },
      { path: 'b.ts', version: 'v2', parts: [0] },
    ])
    await waitFor(() => expect(onClose).toHaveBeenCalled())
    expect(onAccepted).toHaveBeenCalled()
  })

  it('leaves out a file with choices that are not saved', async () => {
    setConflictDraft(REPO, 'b.ts', { file: { version: 'v2', parts: [], whole: false }, choices: {} })
    dialog()
    await userEvent.click(await screen.findByRole('button', { name: 'Accept 2' }))
    expect(screen.queryByRole('region', { name: 'b.ts' })).not.toBeInTheDocument()
    expect(vi.mocked(ConflictService.AcceptProposals).mock.calls[0][1].map((file) => file.path)).toEqual(['a.ts'])
  })

  it('reads the files again after an error', async () => {
    vi.mocked(ConflictService.AcceptProposals).mockRejectedValue(new Error('a.ts changed.'))
    const { onClose } = dialog()
    await userEvent.click(await screen.findByRole('button', { name: 'Accept 3' }))
    expect(await screen.findByText('a.ts changed.')).toBeInTheDocument()
    expect(ConflictService.GetProposals).toHaveBeenCalledTimes(2)
    expect(onClose).not.toHaveBeenCalled()
  })

  it('counts them, and takes back what was accepted', async () => {
    vi.mocked(ConflictService.GetProposals).mockResolvedValue({ ...PROPOSALS, undoable: 2 })
    vi.mocked(ConflictService.UndoAccepted).mockResolvedValue(['b.ts'])
    const onUndone = vi.fn()
    renderWithDialogs(<ProposalsStrip repoPath={REPO} paths={['a.ts']} refreshKey={0} onUndone={onUndone} />)
    expect(await screen.findByText('3 of 6 conflicts need no decision')).toBeInTheDocument()
    expect(screen.getByText('2 conflicts settled')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent(
      'Left as they are, because they changed since: b.ts',
    )
    expect(onUndone).toHaveBeenCalled()
  })
})

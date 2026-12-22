import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConflictService, StatusService, type ConflictFileInfo, type FileStatus } from '@current-client-bindings/app'
import { REPO, fileStatus, workingTreeFor } from '../../test/factories'
import { giveElementsLayout } from '../../test/bindings'
import { renderWithDialogs } from '../../test/render'
import ChangesView from '../working-copy/ChangesView'
import { setConflictDraft } from './drafts'

const PATH = 'src/app.ts'
const conflict = (ours: string, theirs: string, base?: string) => ({
  conflict: true,
  text: '',
  ours,
  theirs,
  base: base ?? '',
  hasBase: base !== undefined,
  proposal: null,
})
const text = (text: string) => ({
  conflict: false,
  text,
  ours: '',
  theirs: '',
  base: '',
  hasBase: false,
  proposal: null,
})
const LONG = Array.from({ length: 12 }, (_, i) => `line ${i + 1}\n`).join('')
const FILE: ConflictFileInfo = {
  version: 'v1',
  whole: false,
  parts: [text('top\n'), conflict('A\n', 'AA\n', 'a\n'), text(LONG), conflict('', 'B\n')],
}

const conflicted = fileStatus(PATH, { indexStatus: 'U', worktreeStatus: 'U', conflicted: true })
const view = (files: FileStatus[], key = 'one') => (
  <ChangesView key={key} repoPath={REPO} workingTree={workingTreeFor(files)} />
)
const show = () => renderWithDialogs(view([conflicted]))
const region = (n: number) => screen.findByRole('region', { name: `Conflict ${n} of 2` })
const result = (n: number) => screen.getByRole('textbox', { name: `Result of conflict ${n}` })
const saved = () => vi.mocked(ConflictService.SaveConflictFile).mock.calls

beforeEach(() => {
  giveElementsLayout()
  setConflictDraft(REPO, PATH, null)
  vi.mocked(ConflictService.GetConflictSides).mockResolvedValue({ ours: 'main', theirs: 'feature' })
  vi.mocked(ConflictService.GetConflictFile).mockImplementation((async () => ({ ...FILE })) as never)
  vi.mocked(ConflictService.SaveConflictFile).mockResolvedValue()
  vi.mocked(ConflictService.ConflictMarkerLine).mockResolvedValue(3)
  vi.mocked(StatusService.StageFile).mockResolvedValue()
})

describe('resolving a conflicted file', () => {
  it('takes a side, both or typed text for each conflict, and writes nothing until it is told to', async () => {
    show()
    const first = await region(1)
    expect(screen.getByText('2 of 2 conflicts left')).toBeInTheDocument()
    await userEvent.click(within(first).getByRole('button', { name: /^Use main/ }))
    expect(result(1)).toHaveValue('A')
    await userEvent.click(within(first).getByRole('button', { name: /^Use both/ }))
    expect(result(1)).toHaveValue('A\nAA')
    await userEvent.click(within(first).getByRole('button', { name: 'Other way around' }))
    expect(result(1)).toHaveValue('AA\nA')
    await userEvent.type(result(1), '!')
    expect(screen.getByText('1 of 2 conflicts left')).toBeInTheDocument()

    const second = await region(2)
    await userEvent.click(within(second).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(within(second).getByRole('button', { name: 'Reset' }))
    expect(result(2)).toHaveValue('')
    // A side without the lines settles it too, with nothing kept.
    await userEvent.click(within(second).getByRole('button', { name: /^Use main/ }))
    expect(result(2)).toHaveAttribute('placeholder', 'Nothing is kept')
    expect(screen.getByText('No conflicts left')).toBeInTheDocument()
    expect(saved()).toEqual([])

    await userEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    await waitFor(() => expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, PATH))
    expect(saved()).toEqual([
      [
        REPO,
        PATH,
        'v1',
        [
          { part: 1, take: 'text', text: 'AA\nA!\n' },
          { part: 3, take: 'ours', text: '' },
        ],
      ],
    ])
    expect(vi.mocked(ConflictService.SaveConflictFile).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(StatusService.StageFile).mock.invocationCallOrder[0],
    )
  })

  it('edits the text around the conflicts, folded where it is long', async () => {
    show()
    await region(1)
    await userEvent.type(screen.getByRole('textbox', { name: 'Text before the first conflict' }), ' line')
    expect(screen.queryByRole('textbox', { name: 'Text after a conflict' })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: '6 lines without a conflict' }))
    const between = screen.getByRole('textbox', { name: 'Text after a conflict' })
    await userEvent.type(between, 'x')
    await userEvent.type(between, '{Backspace}')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(saved()[0][3]).toEqual([{ part: 0, take: 'text', text: 'top line\n' }])
    expect(StatusService.StageFile).not.toHaveBeenCalled()
  })

  it('shows what both sides started from, where that is known', async () => {
    show()
    const first = await region(1)
    await userEvent.click(within(first).getByRole('button', { name: 'Show base' }))
    expect(within(first).getByRole('group', { name: 'Base' })).toHaveTextContent('a')
    expect(within(await region(2)).getByRole('button', { name: 'Show base' })).toBeDisabled()
  })

  it('says how a rule would settle a conflict, and leaves it to be taken', async () => {
    const proposed = (ours: string, theirs: string, take: string, reason: string, sure: boolean) => ({
      ...conflict(ours, theirs),
      proposal: { take, reason, sure },
    })
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({
      ...FILE,
      parts: [
        proposed('a\n', ' a\n', 'ours', 'The sides differ only in whitespace', true),
        text('mid\n'),
        proposed('b\n', 'c\n', 'ours-theirs', 'Both sides only added lines', false),
      ],
    })
    show()
    const first = await region(1)
    expect(first).toHaveTextContent('The sides differ only in whitespace.')
    expect(await region(2)).toHaveTextContent('Both sides only added lines, so the order may matter.')
    expect(result(1)).toHaveValue('')
    await userEvent.click(within(first).getByRole('button', { name: 'Keep main' }))
    expect(result(1)).toHaveValue('a')
    await userEvent.click(within(await region(2)).getByRole('button', { name: 'Keep both' }))
    expect(result(2)).toHaveValue('b\nc')
  })

  it('goes from conflict to conflict and takes a side by keyboard, but not while typing', async () => {
    show()
    await region(1)
    await userEvent.keyboard('{F7}')
    expect(await region(2)).toHaveFocus()
    await userEvent.keyboard('2')
    expect(result(2)).toHaveValue('B')
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    expect(await region(1)).toHaveFocus()
    await userEvent.type(result(1), '3')
    expect(result(1)).toHaveValue('3')
  })

  it('keeps the choices while the view starts over', async () => {
    const { rerender } = show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    rerender(view([conflicted], 'two'))
    await region(1)
    expect(result(1)).toHaveValue('AA')
  })

  it('never saves over a file that changed on disk, and keeps the choices until told otherwise', async () => {
    const { rerender } = show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({ ...FILE, version: 'v2', parts: [text('new\n')] })
    rerender(view([conflicted]))
    expect(await screen.findByText(/^The file has changed on disk/)).toBeInTheDocument()
    expect(result(1)).toHaveValue('AA')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Mark resolved' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Read it again…' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Read again' }))
    expect(screen.getByRole('textbox', { name: 'The file' })).toHaveValue('new')
  })

  it('keeps the choices when they could not be saved', async () => {
    vi.mocked(ConflictService.SaveConflictFile).mockRejectedValue(new Error('The disk is full.'))
    show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(await screen.findByText('Could not resolve here: The disk is full.')).toBeInTheDocument()
    expect(result(1)).toHaveValue('AA')
  })

  it('shows the file as it is after a save', async () => {
    show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    let read: (file: ConflictFileInfo) => void = () => {}
    vi.mocked(ConflictService.GetConflictFile).mockReturnValue(new Promise((resolve) => (read = resolve)) as never)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    // Until then it can't be edited, since that would be for the file as it was.
    expect(result(1)).toHaveAttribute('readonly')
    // What's in the file already isn't written again.
    await userEvent.click(screen.getByRole('checkbox', { name: `Mark ${PATH} resolved` }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent('still has conflict markers, from line 3')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(saved()).toHaveLength(1)
    await act(async () => read({ ...FILE, version: 'v2', parts: [text('top\nAA\n'), FILE.parts[3]] }))
    expect(screen.getByText('1 of 1 conflict left')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save' })).not.toBeInTheDocument()
  })

  it('asks before marking it resolved with a conflict left', async () => {
    show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(`${PATH} still has 1 conflict. What was chosen so far is saved.`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(saved()).toEqual([])
    expect(StatusService.StageFile).not.toHaveBeenCalled()
  })

  it('saves the choices of each file when several are marked resolved at once', async () => {
    vi.mocked(ConflictService.ConflictMarkerLine).mockResolvedValue(0)
    vi.mocked(StatusService.StageFiles).mockResolvedValue()
    const other = fileStatus('src/b.ts', { indexStatus: 'U', worktreeStatus: 'U', conflicted: true })
    renderWithDialogs(view([conflicted, other]))
    await userEvent.click(screen.getByRole('button', { name: PATH }))
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(within(await region(2)).getByRole('button', { name: /^Use feature/ }))
    fireEvent.mouseDown(screen.getByRole('button', { name: 'src/b.ts' }), { ctrlKey: true, metaKey: true })
    fireEvent.contextMenu(screen.getByRole('button', { name: 'src/b.ts' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Mark 2 files resolved' }))
    await waitFor(() => expect(StatusService.StageFiles).toHaveBeenCalledWith(REPO, [PATH, 'src/b.ts']))
    expect(saved().map((call) => call[1])).toEqual([PATH])
  })

  it('forgets the choices once the file is no longer in conflict', async () => {
    const { rerender } = show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    rerender(view([fileStatus(PATH, { indexStatus: 'M', worktreeStatus: '.' })]))
    rerender(view([conflicted], 'later'))
    await region(1)
    expect(result(1)).toHaveValue('')
  })
})

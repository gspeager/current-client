import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ConflictService, StatusService, type ConflictFileInfo, type FileStatus } from '@current-client-bindings/app'
import { REPO, fileStatus, workingTreeFor } from '../../test/factories'
import { giveElementsLayout } from '../../test/bindings'
import { renderWithDialogs } from '../../test/render'
import ChangesView from '../working-copy/ChangesView'
import { useWorkingTree } from '../working-copy/useWorkingTree'
import { setConflictDraft } from './drafts'

const PATH = 'src/app.ts'
const conflict = (ours: string, theirs: string, base?: string, line = 1, theirsLine = 1) => ({
  conflict: true,
  text: '',
  markers: [],
  ours,
  theirs,
  base: base ?? '',
  hasBase: base !== undefined,
  line,
  theirsLine,
  proposal: null,
})
const text = (text: string, markers: string[] = [], line = 1) => ({
  conflict: false,
  text,
  markers,
  ours: '',
  theirs: '',
  base: '',
  hasBase: false,
  line,
  theirsLine: 0,
  proposal: null,
})
const LONG = Array.from({ length: 12 }, (_, i) => `line ${i + 1}\n`).join('')
const FILE: ConflictFileInfo = {
  version: 'v1',
  whole: false,
  parts: [
    text('top\n'),
    conflict('A\n', 'AA\n', 'a\n', 3, 5),
    text(LONG, [], 7),
    conflict('', 'B\n', undefined, 20, 21),
  ],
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
    await userEvent.click(within(first).getByRole('button', { name: /^Use both( |$|3)/ }))
    expect(result(1)).toHaveValue('A\nAA')
    await userEvent.click(within(first).getByRole('button', { name: /^Incoming first/ }))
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

  it('numbers lines as the file on disk has them, on both sides of a fold and in a field', async () => {
    show()
    const numbers = (within: Element) =>
      [...within.querySelectorAll('[data-line]')].map((line) => [
        line.getAttribute('data-line'),
        line.textContent?.trim(),
      ])
    const first = await region(1)
    expect(numbers(within(first).getByRole('group', { name: 'main' }))).toEqual([['3', 'A']])
    expect(numbers(within(first).getByRole('group', { name: 'feature' }))).toEqual([['5', 'AA']])
    expect(numbers(result(1).parentElement!)).toEqual([])

    const fold = screen.getByRole('button', { name: '6 lines without a conflict' })
    const around = numbers(fold.parentElement!)
    expect(around[0]).toEqual(['7', 'line 1'])
    expect(around[3]).toEqual(['16', 'line 10'])
    await userEvent.click(fold)
    const between = screen.getByRole('textbox', { name: 'Text after a conflict' })
    expect(numbers(between.parentElement!)[11]).toEqual(['18', 'line 12'])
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
    expect(within(first).getByRole('group', { name: 'feature' })).toHaveTextContent('·a')
    expect(await region(2)).toHaveTextContent('Suggested: use both. Both sides only added lines. The order may matter.')
    expect(result(1)).toHaveValue('')
    await userEvent.click(within(first).getByRole('button', { name: /^Accept/ }))
    expect(result(1)).toHaveValue('a')
    await userEvent.click(within(await region(2)).getByRole('button', { name: /^Accept/ }))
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
    const message = screen.getByRole('textbox', { name: 'Description' })
    await userEvent.click(message)
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    expect(message).toHaveFocus()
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
    const after = { ...FILE, version: 'v2', parts: [text('top\nAA\n'), FILE.parts[3]] }
    vi.mocked(ConflictService.GetConflictFile)
      .mockReturnValueOnce(new Promise((resolve) => (read = resolve)) as never)
      .mockResolvedValue(after)
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    // Until then it can't be edited, since that would be for the file as it was.
    expect(result(1)).toHaveAttribute('readonly')
    // What's in the file already isn't written again.
    await userEvent.click(screen.getByRole('checkbox', { name: `Mark ${PATH} resolved` }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(`${PATH} still has 1 conflict. Mark it resolved anyway?`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(saved()).toHaveLength(1)
    await act(async () => read(after))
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
    vi.mocked(ConflictService.GetConflictFile).mockImplementation((async (_: string, path: string) =>
      path === PATH ? { ...FILE } : { ...FILE, parts: [text('settled\n')] }) as never)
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

  it('asks before marking it resolved with markers left in the text', async () => {
    const edited = text('<<<<<<< HEAD\nmine\n=======\nAA\n>>>>>>> feature\n', ['<<<<<<< HEAD', '>>>>>>> feature'])
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({ ...FILE, parts: [edited] })
    show()
    const whole = await screen.findByRole('textbox', { name: 'The file' })
    expect(screen.getByText('Conflict markers left')).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog).toHaveTextContent(`${PATH} still has lines that look like conflict markers.`)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    fireEvent.change(whole, { target: { value: 'mine' } })
    expect(screen.getByText('No conflicts left')).toBeInTheDocument()
  })

  it('takes no typing while marking it resolved writes the file', async () => {
    let written: () => void = () => {}
    vi.mocked(ConflictService.SaveConflictFile).mockReturnValue(new Promise<void>((r) => (written = r)) as never)
    const { rerender } = show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(within(await region(2)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    await waitFor(() => expect(result(1)).toHaveAttribute('readonly'))
    await act(async () => written())
    expect(StatusService.StageFile).toHaveBeenCalledWith(REPO, PATH)
    // Nor until the status says what became of it.
    expect(result(1)).toHaveAttribute('readonly')
    rerender(view([conflicted]))
    await waitFor(() => expect(result(1)).not.toHaveAttribute('readonly'))
  })

  it('can be edited again when it could not be marked resolved', async () => {
    vi.mocked(StatusService.StageFile).mockRejectedValue(new Error('The index is locked.'))
    const workingTree = workingTreeFor([conflicted])
    renderWithDialogs(<ChangesView repoPath={REPO} workingTree={workingTree} />)
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(within(await region(2)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Mark resolved' }))
    expect(await screen.findByText(/The index is locked/)).toBeInTheDocument()
    expect(result(1)).not.toHaveAttribute('readonly')
    // The file was written, so what's shown is read again.
    expect(workingTree.loadStatus).toHaveBeenCalled()
  })

  it('can be edited after being saved twice at once', async () => {
    let done: () => void = () => {}
    vi.mocked(ConflictService.SaveConflictFile).mockReturnValue(
      new Promise<void>((resolve) => (done = resolve)) as never,
    )
    show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    const save = screen.getByRole('button', { name: 'Save' })
    act(() => {
      save.click()
      save.click()
    })
    await act(async () => done())
    expect(saved()).toHaveLength(1)
    expect(result(1)).not.toHaveAttribute('readonly')
  })

  it('shows a failed save only on its own file', async () => {
    let fail: (err: Error) => void = () => {}
    vi.mocked(ConflictService.SaveConflictFile).mockReturnValue(new Promise((_, reject) => (fail = reject)) as never)
    const other = fileStatus('src/b.ts', { indexStatus: 'U', worktreeStatus: 'U', conflicted: true })
    renderWithDialogs(view([conflicted, other]))
    await userEvent.click(screen.getByRole('button', { name: PATH }))
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    await userEvent.click(screen.getByRole('button', { name: 'src/b.ts' }))
    await region(1)
    await act(async () => fail(new Error('The disk is full.')))
    expect(screen.queryByText(/The disk is full/)).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: PATH }))
    expect(await screen.findByText(/The disk is full/)).toBeInTheDocument()
    expect(result(1)).toHaveValue('AA')
  })

  it('goes back to what was typed after taking a side', async () => {
    show()
    const first = await region(1)
    await userEvent.type(result(1), 'mine')
    await userEvent.click(within(first).getByRole('button', { name: /^Use main/ }))
    expect(result(1)).toHaveValue('A')
    await userEvent.click(within(first).getByRole('button', { name: 'Typed text' }))
    expect(result(1)).toHaveValue('mine')
  })

  it('types new lines at the end of a file without a last one, and a single blank line', async () => {
    vi.mocked(ConflictService.GetConflictFile).mockResolvedValue({
      ...FILE,
      parts: [conflict('A\n', '\n'), text('middle\n'), conflict('B', 'BB')],
    })
    show()
    const first = await region(1)
    await userEvent.type(result(2), 'one{Enter}two')
    expect(result(2)).toHaveValue('one\ntwo')
    await userEvent.type(result(1), '{Enter}')
    expect(result(1)).toHaveAttribute('placeholder', 'One blank line')
    await userEvent.type(result(1), '{Enter}')
    expect(result(1)).toHaveValue('\n')
    await userEvent.type(result(1), '{Backspace}{Backspace}{Enter}')
    expect(within(first).getByRole('group', { name: 'feature' })).toHaveTextContent('One blank line')
    await userEvent.type(result(1), 'x')
    expect(result(1)).toHaveValue('\nx')
    await userEvent.type(result(1), '{Backspace}{Backspace}{Enter}')
    await userEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(saved()[0][3]).toEqual([
      { part: 0, take: 'text', text: '\n' },
      { part: 2, take: 'text', text: 'one\ntwo' },
    ])
  })

  it('says that keeping a side drops the choices too', async () => {
    show()
    await userEvent.click(within(await region(1)).getByRole('button', { name: /^Use feature/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Use one side' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Use main for the whole file' }))
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('So is what was chosen and typed for it here.')
  })

  it('keeps the choices while another repository is shown', async () => {
    const View = ({ repoPath }: { repoPath: string }) => (
      <ChangesView key={repoPath} repoPath={repoPath} workingTree={useWorkingTree(repoPath)} />
    )
    vi.mocked(StatusService.GetStatus).mockImplementation((async (repo: string) =>
      repo === REPO ? [conflicted] : [fileStatus('other.ts')]) as never)
    const { rerender } = renderWithDialogs(<View repoPath={REPO} />)
    await userEvent.type(await screen.findByRole('textbox', { name: 'Result of conflict 1' }), 'mine')
    rerender(<View repoPath="/repos/other" />)
    await screen.findByRole('button', { name: 'other.ts' })
    rerender(<View repoPath={REPO} />)
    await region(1)
    expect(result(1)).toHaveValue('mine')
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

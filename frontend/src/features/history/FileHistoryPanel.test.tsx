import { act, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DiffService, FileDiff, FileVersionInfo, HistoryService, TagService } from '@current-client-bindings/app'
import FileHistoryPanel from './FileHistoryPanel'
import { layoutFileTimeline } from './fileTimelineLayout'
import { IgnoreWhitespaceContext } from '../diff/ignoreWhitespace'
import { giveElementsLayout } from '../../test/bindings'
import { REPO } from '../../test/factories'

const version = (n: number, fields: Partial<FileVersionInfo> = {}) =>
  new FileVersionInfo({
    sha: `${n}`.repeat(40),
    parentShas: n > 1 ? [`${n - 1}`.repeat(40)] : [],
    subject: `change ${n}`,
    authorName: 'Ada',
    date: `2026-11-0${n}T10:00:00Z`,
    path: 'src/notes.txt',
    counted: true,
    added: n,
    ...fields,
  })
const sha = (n: number) => `${n}`.repeat(40)
// The newest first, renamed by the third.
const VERSIONS = [
  version(4),
  version(3, { oldPath: 'src/old.txt' }),
  version(2, { path: 'src/old.txt', added: 0, binary: true }),
  version(1, { path: 'src/old.txt' }),
]
const added = (content: string) =>
  new FileDiff({
    hunks: [
      {
        header: '@@ -0,0 +1 @@',
        raw: '',
        lines: [{ kind: 'added', oldLine: 0, newLine: 1, content, moved: false, inOurs: false, inTheirs: false }],
      },
    ],
  })

const setUp = (versions = VERSIONS) => {
  giveElementsLayout()
  vi.mocked(HistoryService.GetFileVersions).mockResolvedValue(versions)
  vi.mocked(TagService.ListTags).mockResolvedValue([])
  vi.mocked(DiffService.GetRefDiff).mockImplementation((async (_: string, path: string, _from: string, to: string) =>
    added(`${path} at ${to[0]}`)) as unknown as typeof DiffService.GetRefDiff)
  vi.mocked(DiffService.GetRenameDiff).mockImplementation((async (_: string, old: string, path: string) =>
    added(`${old} to ${path}`)) as unknown as typeof DiffService.GetRenameDiff)
}
const show = () => render(<FileHistoryPanel repoPath={REPO} path="src/notes.txt" onClose={vi.fn()} />)

describe('FileHistoryPanel', () => {
  it("steps through versions by keyboard, each diffed by the file's name then", async () => {
    setUp()
    show()
    expect(await screen.findByText('src/notes.txt at 4')).toBeInTheDocument()
    expect(screen.getByRole('listbox', { name: 'Versions' })).toHaveFocus()

    await userEvent.keyboard('{ArrowDown}')
    expect(await screen.findByText('src/old.txt to src/notes.txt')).toBeInTheDocument()
    await userEvent.keyboard('{ArrowDown}')
    expect(await screen.findByText('src/old.txt at 2')).toBeInTheDocument()
    await userEvent.keyboard('{End}')
    expect(await screen.findByText('src/old.txt at 1')).toBeInTheDocument()
  })

  it('has one selection in the timeline and the list, and says what each bubble is', async () => {
    setUp()
    show()
    const timeline = await screen.findByRole('listbox', { name: 'Timeline' })
    const bubble = () => within(timeline).getByRole('option').getAttribute('aria-label')
    const row = () => within(screen.getByRole('listbox', { name: 'Versions' })).getByRole('option', { selected: true })
    expect(bubble()).toMatch(/^change 4, 4444444, by Ada, .*2026, 4 lines added$/)

    act(() => timeline.focus())
    await userEvent.keyboard('{ArrowLeft}')
    expect(bubble()).toMatch(/3 lines added, renamed from src\/old\.txt$/)
    expect(row()).toHaveTextContent('change 3')
    await userEvent.keyboard('{ArrowLeft}')
    expect(bubble()).toMatch(/binary$/)
    await userEvent.keyboard('{Home}')
    expect(row()).toHaveTextContent('change 1')

    await userEvent.click(screen.getByRole('option', { name: /change 4/ }))
    expect(bubble()).toMatch(/^change 4/)
  })

  it('lists the newest versions while the rest are counted, and keeps the selection then', async () => {
    setUp()
    let count: (versions: FileVersionInfo[]) => void = () => {}
    vi.mocked(HistoryService.GetFileVersions).mockImplementation(((_repo: string, _path: string, limit: number) =>
      limit > 0
        ? Promise.resolve(VERSIONS.slice(0, 2))
        : new Promise((resolve) => (count = resolve))) as unknown as typeof HistoryService.GetFileVersions)
    show()
    await userEvent.click(await screen.findByRole('option', { name: /change 3/ }))
    expect(screen.queryByRole('listbox', { name: 'Timeline' })).not.toBeInTheDocument()

    await act(async () => count([version(5), ...VERSIONS]))
    expect(screen.getByRole('listbox', { name: 'Timeline' })).toBeInTheDocument()
    expect(screen.getAllByRole('option', { selected: true })).toHaveLength(2)
    for (const option of screen.getAllByRole('option', { selected: true })) {
      expect(option).toHaveAccessibleName(/change 3/)
    }
    expect(screen.getByRole('option', { name: /change 1/ })).toBeInTheDocument()
  })

  it('steps along the timeline by date, whatever order the commits are in', async () => {
    setUp([version(1), version(3), version(2)])
    show()
    const timeline = await screen.findByRole('listbox', { name: 'Timeline' })
    const bubble = () => within(timeline).getByRole('option')
    act(() => timeline.focus())
    await userEvent.keyboard('{End}')
    expect(bubble()).toHaveAccessibleName(/^change 3/)
    expect(bubble()).toHaveAttribute('aria-posinset', '3')
    await userEvent.keyboard('{ArrowLeft}')
    expect(bubble()).toHaveAccessibleName(/^change 2/)
    await userEvent.keyboard('{ArrowLeft}')
    expect(bubble()).toHaveAccessibleName(/^change 1/)
  })

  it('selects the bubble clicked, and says what it was copied from when pointed at', async () => {
    setUp([version(4), version(1, { oldPath: 'src/first.txt', copied: true })])
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000)
    show()
    const timeline = await screen.findByRole('listbox', { name: 'Timeline' })
    const { x, y } = layoutFileTimeline([version(4), version(1)], [], 1000).bubbles.find(({ index }) => index === 1)!
    fireEvent.mouseMove(timeline, { clientX: x, clientY: y })
    expect(await screen.findByText('Copied from', { exact: false, selector: '.hover-card-line' })).toHaveTextContent(
      'Copied from src/first.txt',
    )
    fireEvent.click(timeline, { clientX: x, clientY: y })
    expect(within(timeline).getByRole('option')).toHaveAccessibleName(/^change 1, .*copied from src\/first\.txt$/)
    expect(await screen.findByText('src/first.txt to src/notes.txt')).toBeInTheDocument()
  })

  it('lists every version without the lines when they can’t be counted', async () => {
    setUp()
    const answer = (whole: () => Promise<FileVersionInfo[]>) =>
      vi
        .mocked(HistoryService.GetFileVersions)
        .mockImplementation(((_repo: string, _path: string, limit: number, count: boolean) =>
          count
            ? Promise.reject(new Error('missing blob'))
            : limit > 0
              ? Promise.resolve(VERSIONS.slice(0, 2))
              : whole()) as unknown as typeof HistoryService.GetFileVersions)
    answer(() => Promise.resolve(VERSIONS))
    const { unmount } = show()
    expect(await screen.findByRole('listbox', { name: 'Timeline' })).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /change 1/ })).toBeInTheDocument()

    unmount()
    answer(() => Promise.reject(new Error('missing tree')))
    show()
    expect(await screen.findByText(/only the newest versions are listed: missing tree/)).toBeInTheDocument()
    expect(screen.getByRole('option', { name: /change 3/ })).toBeInTheDocument()
  })

  it('keeps the last diff for a moment, then says the next is loading', async () => {
    setUp()
    show()
    await screen.findByText('src/notes.txt at 4')
    vi.mocked(DiffService.GetRenameDiff).mockReturnValue(new Promise(() => {}) as never)
    await userEvent.keyboard('{ArrowDown}')
    expect(screen.getByText('src/notes.txt at 4')).toBeInTheDocument()
    expect(await screen.findByText('Loading diff…')).toBeInTheDocument()
    expect(screen.queryByText('src/notes.txt at 4')).not.toBeInTheDocument()
  })

  it('starts from Settings’ whitespace choice, which the panel can change', async () => {
    setUp([version(2)])
    render(
      <IgnoreWhitespaceContext.Provider value>
        <FileHistoryPanel repoPath={REPO} path="src/notes.txt" onClose={vi.fn()} />
      </IgnoreWhitespaceContext.Provider>,
    )

    await screen.findByText('src/notes.txt at 2')
    expect(DiffService.GetRefDiff).toHaveBeenLastCalledWith(REPO, 'src/notes.txt', sha(1), sha(2), false, true)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ignore whitespace' }))
    await vi.waitFor(() =>
      expect(DiffService.GetRefDiff).toHaveBeenLastCalledWith(REPO, 'src/notes.txt', sha(1), sha(2), false, false),
    )
  })
})

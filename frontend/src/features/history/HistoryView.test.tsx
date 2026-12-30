import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  type BranchInfo,
  BranchService,
  ChangedFile,
  type CommitInfo,
  CompareService,
  CurrentUserInfo,
  DiffService,
  FileDiff,
  GraphNode,
  HistoryService,
  IdentityInfo,
  IdentityService,
  HostService,
  PlatformService,
  RemoteService,
  ReviewThread,
  ReviewThreads,
} from '@current-client-bindings/app'
import { Links } from '@current-client-bindings/core/hostlink'
import { DialogProvider } from '../../components/chrome/DialogProvider'
import { giveElementsLayout } from '../../test/bindings'
import { decodeBase64 } from '../../lib/base64'
import { DensityContext } from '../../lib/density'
import { ReadThroughContext } from '../../lib/readThrough'
import HistoryView from './HistoryView'
import { renderWithDialogs } from '../../test/render'
import { Report } from '@current-client-bindings/core/moved'
import { REPO } from '../../test/factories'

vi.mock('../../lib/pictureFonts', () => ({ PICTURE_FONTS: [] }))

function commit(sha: string, subject: string, parentShas: string[]): CommitInfo {
  return {
    sha,
    parentShas,
    authorName: 'Ada Lovelace',
    authorEmail: 'ada@example.com',
    date: '2026-01-10T12:00:00Z',
    subject,
    body: '',
    coAuthors: [],
  }
}

const history = [
  commit('b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1', 'Fix login redirect', [
    'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
  ]),
  commit('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0', 'Initial commit', []),
]

function renderHistory(props: Partial<Parameters<typeof HistoryView>[0]> = {}) {
  renderWithDialogs(<HistoryView repoPath={REPO} {...props} />)
}

beforeEach(() => giveElementsLayout())

describe('HistoryView', () => {
  describe('saving as an image', () => {
    const nodeOf = ({ sha }: { sha: string }) =>
      new GraphNode({ sha, lane: 0, hasChild: true, parentLanes: [0], convergingLanes: [], passThrough: [] })
    const opened = async () => {
      await userEvent.click(screen.getByRole('button', { name: 'Export' }))
      await userEvent.click(screen.getByRole('menuitem', { name: 'Save as image…' }))
      return within(screen.getByRole('dialog', { name: 'Save as image' }))
    }
    const saved = async (dialog: ReturnType<typeof within>) => {
      vi.mocked(PlatformService.SaveImage).mockResolvedValue(true)
      await userEvent.click(dialog.getByRole('button', { name: 'SVG' }))
      await userEvent.click(dialog.getByRole('button', { name: 'Save…' }))
      const svg = new TextDecoder().decode(decodeBase64(vi.mocked(PlatformService.SaveImage).mock.lastCall![0]))
      return [...svg.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => m[1])
    }

    beforeEach(() => {
      vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1200)
      vi.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(800)
      vi.mocked(HistoryService.ComputeGraphLayout).mockImplementation(
        (refs) => Promise.resolve((refs ?? []).map(nodeOf)) as never,
      )
    })

    it('waits for something to save', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      renderHistory()
      fireEvent.click(screen.getByRole('button', { name: 'Export' }))
      expect(screen.getByRole('menuitem', { name: 'Save as image…' })).toBeDisabled()
      await userEvent.keyboard('{Escape}')
      await screen.findByRole('row', { name: /Initial commit/ })
      const said = await saved(await opened())
      expect(said).toEqual(expect.arrayContaining(['app', 'Fix login redirect', 'Initial commit']))
      expect(said).toContain('Commit graph, all branches')
    })

    it('saves what is on screen while the list bounces past its top', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      renderHistory()
      await screen.findByRole('row', { name: /Initial commit/ })
      vi.spyOn(Element.prototype, 'scrollTop', 'get').mockReturnValue(-40)
      expect(await saved(await opened())).toContain('Initial commit')
    })

    it('loads enough to save 500', async () => {
      vi.mocked(HistoryService.GetHistory).mockImplementation(
        (_repo, limit, skip) =>
          Promise.resolve(
            Array.from({ length: limit }, (_, i) =>
              commit(String(skip + i).padStart(40, '0'), `Commit ${skip + i}`, []),
            ),
          ) as never,
      )
      renderHistory()
      await screen.findByRole('row', { name: /Commit 0/ })
      const dialog = await opened()
      await userEvent.selectOptions(dialog.getByRole('combobox'), 'From the top')
      const field = await dialog.findByRole('spinbutton', { name: 'How many, up to 500' })
      await userEvent.clear(field)
      await userEvent.type(field, '450')
      expect((await saved(dialog)).filter((text) => /^Commit \d/.test(text))).toHaveLength(450)
    })

    it('sets the Filters menu from what is typed in the box', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      renderHistory()
      await screen.findByRole('row', { name: /Initial commit/ })
      await userEvent.type(screen.getByRole('searchbox'), 'author:"Ada Lovelace" since:7d initial')

      await vi.waitFor(() =>
        expect(HistoryService.GetHistory).toHaveBeenLastCalledWith(
          REPO,
          expect.any(Number),
          0,
          expect.objectContaining({
            author: 'Ada Lovelace',
            since: expect.stringMatching(/^\d{4}-\d{2}-\d{2} 00:00:00$/),
          }),
        ),
      )
      expect(screen.getByRole('textbox', { name: 'Author filter' })).toHaveValue('Ada Lovelace')
      expect(screen.getByRole('combobox', { name: 'Date filter' })).toHaveValue('7d')
      expect(screen.getByLabelText('Filters, 2 on')).toBeInTheDocument()
      expect(screen.getByRole('row', { name: /Initial commit/ })).toBeInTheDocument()
    })

    it('shows a typed type in the menu where the repository has no Conventional Commits', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      renderHistory()
      await screen.findByRole('row', { name: /Initial commit/ })
      expect(screen.queryByRole('combobox', { name: 'Type filter' })).toBeNull()
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'type:fix' } })
      expect(await screen.findByRole('combobox', { name: 'Type filter' })).toBeInTheDocument()
      expect(screen.getByLabelText('Filters, 1 on')).toBeInTheDocument()
    })

    it('writes a change in the Filters menu into the box', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      renderHistory()
      await screen.findByRole('row', { name: /Initial commit/ })
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'login' } })
      fireEvent.change(screen.getByRole('textbox', { name: 'Author filter' }), { target: { value: 'Ada Lovelace' } })
      fireEvent.change(screen.getByRole('combobox', { name: 'Date filter' }), { target: { value: '30d' } })
      expect(screen.getByRole('searchbox')).toHaveValue('login author:"Ada Lovelace" since:30d')
      fireEvent.change(screen.getByRole('combobox', { name: 'Date filter' }), { target: { value: '' } })
      expect(screen.getByRole('searchbox')).toHaveValue('login author:"Ada Lovelace"')
    })

    it('says what narrows the list, without who when names are left out', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      renderHistory({ firstParent: true })
      await screen.findByRole('row', { name: /Initial commit/ })
      fireEvent.change(screen.getByRole('textbox', { name: 'Author filter' }), { target: { value: 'ada' } })
      fireEvent.click(screen.getByRole('checkbox', { name: 'Hide merges' }))
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'author:ada Lovelace' } })
      await screen.findByRole('row', { name: /Initial commit/ })
      const named = await saved(await opened())
      expect(named).toContain(
        'Commit graph, all branches, first parent only, without merges, by ada, matching “Lovelace”',
      )
      const dialog = await opened()
      await userEvent.click(dialog.getByRole('checkbox', { name: /names/ }))
      const without = await saved(dialog)
      expect(without.join(' ')).not.toMatch(/ada|lovelace/i)
      expect(without).toContain(
        'Commit graph, all branches, first parent only, without merges, by one author, matching a search',
      )
    })
  })

  it('opens the inspector for a clicked commit and reports the selection', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    const onSelectedShaChange = vi.fn()
    renderHistory({ onSelectedShaChange })

    await userEvent.click(await screen.findByRole('row', { name: /Initial commit/ }))

    expect(onSelectedShaChange).toHaveBeenCalledWith(history[1].sha, null)
    expect(HistoryService.GetChangedFiles).toHaveBeenCalledWith(REPO, history[1].sha)
    expect(screen.getByRole('button', { name: 'Copy full commit hash' }).parentElement).toHaveTextContent('a1b2c3d')
  })

  it('tightens its rows in compact density', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    render(
      <DensityContext.Provider value="compact">
        <DialogProvider>
          <HistoryView repoPath={REPO} />
        </DialogProvider>
      </DensityContext.Provider>,
    )

    expect(await screen.findByRole('row', { name: /Initial commit/ })).toHaveStyle({ height: '24px' })
  })

  it('shows sizes in steps when they are on, asking for no merge and for each commit once', async () => {
    const sizes = [
      commit('5120000000000000000000000000000000000001', 'Merge topic', ['a', 'b']),
      commit('5120000000000000000000000000000000000002', 'Update the lockfile', ['a']),
      commit('5120000000000000000000000000000000000003', 'Fix a typo', ['a']),
      commit('5120000000000000000000000000000000000004', 'Add a picture', ['a']),
    ]
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(sizes)
    vi.mocked(HistoryService.GetCommitSizes).mockResolvedValue({
      [sizes[1].sha]: { added: 9000, removed: 1000, files: 1 },
      [sizes[2].sha]: { added: 1, removed: 1, files: 2 },
      [sizes[3].sha]: { added: 0, removed: 0, files: 1 },
    })
    const view = renderWithDialogs(<HistoryView repoPath={REPO} commitSizes />)

    expect(await screen.findByRole('img', { name: '+9,000 -1,000 in 1 file' })).toHaveStyle({ width: '100%' })
    expect(screen.getByRole('img', { name: '+1 -1 in 2 files' })).toHaveStyle({ width: '20%' })
    expect(screen.getByRole('img', { name: 'No lines changed in 1 file' })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Size' })).toBeInTheDocument()
    expect(HistoryService.GetCommitSizes).toHaveBeenCalledExactlyOnceWith(
      REPO,
      sizes.slice(1).map((c) => c.sha),
    )

    view.unmount()
    renderHistory({ commitSizes: true })
    expect(await screen.findByRole('img', { name: '+1 -1 in 2 files' })).toBeInTheDocument()
    // Past the pause a second read would wait for.
    await act(() => new Promise((resolve) => setTimeout(resolve, 250)))
    expect(HistoryService.GetCommitSizes).toHaveBeenCalledOnce()
  })

  it('links issue references in the row and the inspector to the host', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([{ ...history[0], subject: 'Fix login (#12)' }, history[1]])
    vi.mocked(RemoteService.HostLinks).mockResolvedValue(
      new Links({ issue: 'https://github.com/o/r/issues/', root: 'https://github.com/', issuePath: '/issues/' }),
    )
    vi.mocked(PlatformService.OpenWebPage).mockResolvedValue()
    const onSelectedShaChange = vi.fn()
    renderHistory({ onSelectedShaChange })

    const rowLink = await screen.findByRole('link', { name: '#12' })
    expect(rowLink).toHaveAttribute('href', 'https://github.com/o/r/issues/12')
    await userEvent.click(rowLink)
    expect(PlatformService.OpenWebPage).toHaveBeenCalledWith('https://github.com/o/r/issues/12')
    expect(onSelectedShaChange).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('row', { name: /Fix login/ }))
    expect(screen.getAllByRole('link', { name: '#12' })).toHaveLength(2)
  })

  it('lists co-authors in the inspector', async () => {
    const paired = {
      ...history[1],
      coAuthors: [
        { name: 'Grace Hopper', email: 'grace@example.com' },
        { name: 'Alan Turing', email: '' },
      ],
    }
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([history[0], paired])
    renderHistory({ initialSelectedSha: paired.sha })

    const label = await screen.findByText('Co-authors')
    expect(label.parentElement).toHaveTextContent('Grace Hopper, Alan Turing')
    expect(screen.getByText('Grace Hopper')).toHaveAttribute('title', 'grace@example.com')
  })

  it('shows no co-authors row for a commit without them', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    renderHistory({ initialSelectedSha: history[0].sha })

    await screen.findByRole('button', { name: 'Copy full commit hash' })
    expect(screen.queryByText('Co-authors')).not.toBeInTheDocument()
  })

  it('opens a commit menu with Shift+F10 on the focused row', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    renderHistory()
    const user = userEvent.setup()

    ;(await screen.findByRole('row', { name: /Initial commit/ })).focus()
    await user.keyboard('{Shift>}{F10}{/Shift}')

    const menu = await vi.waitFor(() => document.querySelector<HTMLElement>('.context-menu')!)
    expect(within(menu).getByRole('menuitem', { name: 'Check out' })).toHaveFocus()
    expect(within(menu).getByRole('menuitem', { name: 'Highlight author’s commits' })).toBeInTheDocument()
  })

  it('shows a working-changes row above HEAD that opens Changes, and hides it when clean or filtered', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    vi.mocked(HistoryService.ComputeGraphLayout).mockImplementation(
      (refs) =>
        Promise.resolve(
          refs.map((r, i) => new GraphNode({ sha: r.sha, lane: 0, hasChild: i > 0, parentLanes: [0] })),
        ) as never,
    )
    vi.mocked(IdentityService.GetCurrentUser).mockResolvedValue(
      new CurrentUserInfo({ name: 'Grace Hopper', email: 'grace@example.com', initials: 'GH', color: 'teal' }),
    )
    const onOpenChanges = vi.fn()
    const user = userEvent.setup()
    renderHistory({ changedFiles: 3, onOpenChanges })

    const row = await screen.findByRole('row', { name: /3 uncommitted files/ })
    expect(row.querySelector('circle')).toHaveAttribute('stroke-dasharray')
    // The lane line starts at the node's rim, not its centre.
    expect(row.querySelector('line')).toHaveAttribute('y1', String(32 / 2 + 4.5))
    expect(await within(row).findByText('Grace Hopper')).toBeInTheDocument()
    expect(within(row).getByText('GH')).toBeInTheDocument()
    expect(vi.mocked(HistoryService.ComputeGraphLayout).mock.lastCall?.[0][0]).toEqual({
      sha: 'working-tree',
      parentShas: [history[0].sha],
      uncommitted: true,
    })
    await user.click(row)
    expect(onOpenChanges).toHaveBeenCalled()

    await user.click(screen.getByText('Filters'))
    await user.type(screen.getByRole('textbox', { name: 'Author filter' }), 'Ada')
    await vi.waitFor(() => expect(screen.queryByRole('row', { name: /3 uncommitted files/ })).not.toBeInTheDocument())
    expect(vi.mocked(HistoryService.ComputeGraphLayout).mock.lastCall?.[0][0].sha).toBe(history[0].sha)

    cleanup()
    renderHistory({ changedFiles: 0, onOpenChanges })
    await screen.findByRole('row', { name: /Fix login redirect/ })
    expect(screen.queryByText(/uncommitted files/)).not.toBeInTheDocument()
  })

  describe('other worktrees', () => {
    const [tip, base] = history
    const worktrees = [
      { path: '/work/app', branch: 'main', head: tip.sha, changed: 2 },
      { path: '/work/fix', branch: 'fix/login', head: base.sha, changed: 1 },
      { path: '/work/review', branch: '', head: base.sha, changed: 4 },
      { path: '/work/old', branch: 'old', head: 'not-in-the-list', changed: 9 },
    ]
    const shownRows = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((row) => row.getAttribute('aria-label')!.replace(/(, HEAD)?, \w{7}, Ada Lovelace, .*$/, ''))
    beforeEach(() => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      vi.mocked(HistoryService.ComputeGraphLayout).mockImplementation(
        (refs) => Promise.resolve(refs.map((r) => new GraphNode({ sha: r.sha, lane: 0, parentLanes: [0] }))) as never,
      )
    })

    it('have a row each above the commit they are on, under the open one, that opens them', async () => {
      const onOpenWorktree = vi.fn()
      renderHistory({ changedFiles: 3, onOpenChanges: vi.fn(), worktrees, onOpenWorktree })
      await screen.findByRole('row', { name: /^3 uncommitted/ })
      expect(shownRows()).toEqual([
        '3 uncommitted files',
        'main, 2 uncommitted files',
        'Fix login redirect',
        'fix/login, 1 uncommitted file',
        'review, 4 uncommitted files',
        'Initial commit',
      ])
      await userEvent.click(screen.getByRole('row', { name: /^review/ }))
      expect(onOpenWorktree).toHaveBeenCalledExactlyOnceWith('/work/review')

      await userEvent.type(screen.getByRole('searchbox'), 'commit')
      await vi.waitFor(() => expect(shownRows()).toEqual(['Initial commit']))
    })

    it('are passed by the arrow keys, and opened by Enter', async () => {
      const onOpenWorktree = vi.fn()
      renderHistory({ worktrees, onOpenWorktree })
      const top = await screen.findByRole('row', { name: /^Fix login redirect/ })
      await screen.findByRole('row', { name: /^review/ })
      await userEvent.click(top)

      await userEvent.keyboard('{ArrowDown}{ArrowDown}')
      expect(screen.getByRole('row', { name: /^review/ })).toHaveFocus()
      await userEvent.keyboard('{ArrowDown}')
      expect(screen.getByRole('row', { name: /^Initial commit/ })).toHaveFocus()
      expect(screen.getByRole('row', { name: /^Initial commit/ })).toHaveAttribute('aria-selected', 'true')
      expect(onOpenWorktree).not.toHaveBeenCalled()

      await userEvent.keyboard('{ArrowUp}{Enter}')
      expect(onOpenWorktree).toHaveBeenCalledExactlyOnceWith('/work/review')
    })

    it('leave what is on screen where it is when one comes or goes above it', async () => {
      const props = { repoPath: REPO, onOpenWorktree: vi.fn() }
      const { rerender } = renderWithDialogs(<HistoryView {...props} />)
      await screen.findByRole('row', { name: /Initial commit/ })
      const scroller = document.querySelector('.history-scroll')!
      const show = async (shown: typeof worktrees) => {
        rerender(<HistoryView {...props} worktrees={shown} />)
        await act(async () => {})
      }

      await show(worktrees.slice(0, 1))
      expect(shownRows()).toHaveLength(3)
      expect(scroller.scrollTop).toBe(0)

      scroller.scrollTop = 80
      await show(worktrees.slice(0, 3))
      expect(shownRows()).toHaveLength(5)
      expect(scroller.scrollTop).toBe(80 + 2 * 32)
      await show([])
      expect(scroller.scrollTop).toBe(80 - 32)

      // One that checks out an older commit goes from above what's on screen to below it.
      await show([worktrees[0], worktrees[1]])
      scroller.scrollTop = 32
      await show([worktrees[1], { ...worktrees[0], head: base.sha }])
      expect(shownRows()).toHaveLength(4)
      expect(scroller.scrollTop).toBe(0)
    })

    it('leave the list alone when another search finds as many commits', async () => {
      renderHistory({ worktrees, onOpenWorktree: vi.fn() })
      await screen.findByRole('row', { name: /^review/ })
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'login' } })
      await vi.waitFor(() => expect(shownRows()).toEqual(['Fix login redirect']))
      const scroller = document.querySelector('.history-scroll')!
      scroller.scrollTop = 20
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'commit' } })
      await vi.waitFor(() => expect(shownRows()).toEqual(['Initial commit']))
      expect(scroller.scrollTop).toBe(20)
    })
  })

  it('follows only first parents when the toggle is on, saving the choice and drawing one lane', async () => {
    const merge = commit('c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2', 'Merge feature', [history[0].sha, 'side'])
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([merge, ...history])
    vi.mocked(HistoryService.ComputeGraphLayout).mockResolvedValue([])
    const onFirstParentChange = vi.fn()
    renderHistory({ onFirstParentChange })

    await screen.findByRole('row', { name: /Merge feature/ })
    expect(vi.mocked(HistoryService.GetHistory).mock.lastCall?.[3]).toMatchObject({ firstParent: false })
    expect(vi.mocked(HistoryService.ComputeGraphLayout).mock.lastCall?.[0][0].parentShas).toHaveLength(2)

    await userEvent.click(screen.getByRole('checkbox', { name: 'First parent only' }))
    expect(onFirstParentChange).toHaveBeenCalledWith(true)
    await vi.waitFor(() =>
      expect(vi.mocked(HistoryService.GetHistory).mock.lastCall?.[3]).toMatchObject({ firstParent: true }),
    )
    await vi.waitFor(() =>
      expect(vi.mocked(HistoryService.ComputeGraphLayout).mock.lastCall?.[0][0].parentShas).toEqual([history[0].sha]),
    )
  })

  it('highlights one author’s commits, dimming the rest with the graph unchanged, and clears again', async () => {
    const byGrace = {
      ...commit('c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2', 'Add tests', [history[0].sha]),
      authorName: 'Grace Hopper',
      authorEmail: 'grace@example.com',
    }
    const commits = [byGrace, ...history]
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(commits)
    vi.mocked(HistoryService.ComputeGraphLayout).mockResolvedValue(
      commits.map(
        (c) => new GraphNode({ sha: c.sha, lane: 0, parentLanes: [0], convergingLanes: [], passThrough: [] }),
      ),
    )
    vi.mocked(IdentityService.GetIdentities).mockResolvedValue(
      ['G', 'A'].map((initials) => new IdentityInfo({ initials, color: 'red' })),
    )
    renderHistory()
    const user = userEvent.setup()

    const rows = {
      grace: await screen.findByRole('row', { name: /Add tests/ }),
      ada: await screen.findByRole('row', { name: /Fix login redirect/ }),
    }
    const graph = () => [...document.querySelectorAll('.commit-row-graph svg')].map((s) => s.outerHTML)
    const before = graph()
    expect(before).toHaveLength(3)

    await user.click(await within(rows.ada).findByRole('button', { name: 'Highlight commits by Ada Lovelace' }))
    expect(rows.grace).toHaveStyle({ opacity: '0.4' })
    expect(rows.ada).toHaveStyle({ opacity: '1' })
    expect(graph()).toEqual(before)
    // One page; the second call is the one-commit HEAD lookup.
    expect(vi.mocked(HistoryService.GetHistory).mock.calls.filter((c) => c[1] !== 1)).toHaveLength(1)

    await user.click(within(rows.ada).getByRole('button', { name: 'Clear the highlight of Ada Lovelace' }))
    expect(rows.grace).toHaveStyle({ opacity: '1' })

    await user.click(within(rows.grace).getByRole('button', { name: 'Highlight commits by Grace Hopper' }))
    expect(rows.ada).toHaveStyle({ opacity: '0.4' })
    await user.keyboard('{Escape}')
    expect(rows.ada).toHaveStyle({ opacity: '1' })
  })

  describe('several commits', () => {
    const sha = (n: number) => `${n}`.repeat(40)
    // Three on one line, and one from another branch between them.
    const [three, other, two, one] = [
      commit(sha(3), 'Third', [sha(2)]),
      commit(sha(9), 'Elsewhere', [sha(1)]),
      commit(sha(2), 'Second', [sha(1)]),
      commit(sha(1), 'First', []),
    ]
    const row = (name: RegExp) => screen.getByRole('row', { name })
    const selected = () =>
      screen.getAllByRole('row', { selected: true }).map((el) => el.getAttribute('aria-label')!.split(',')[0])
    const setUp = async (props: Parameters<typeof renderHistory>[0] = {}) => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue([three, other, two, one])
      vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([])
      vi.mocked(HistoryService.GetCommitRange).mockImplementation(((_repo: string, a: string, b: string) => {
        const [oldest, newest] = [a, b].sort()
        const apart = newest === other.sha ? 'branches' : ''
        const commits = apart ? [] : [three, two, one].filter((c) => c.sha >= oldest && c.sha <= newest)
        return Promise.resolve({ oldest, newest, base: apart ? '' : sha(0), commits, apart })
      }) as unknown as typeof HistoryService.GetCommitRange)
      vi.mocked(CompareService.GetChangedFiles).mockResolvedValue([
        new ChangedFile({ status: 'R090', path: 'new.ts', origPath: 'old.ts', added: 4, removed: 2 }),
        new ChangedFile({ status: 'M', path: 'same.ts', added: 1 }),
      ])
      renderHistory(props)
      await screen.findByRole('row', { name: /^Third/ })
    }
    const panel = () => within(screen.getByRole('region', { name: 'Selected commits' }))

    it('are read as one change with Shift-click, and singly again with a click', async () => {
      const onSelectedShaChange = vi.fn()
      await setUp({ onSelectedShaChange })
      await userEvent.click(row(/^Third/))
      fireEvent.click(row(/^First/), { shiftKey: true })

      expect(await panel().findByText('3 commits')).toBeInTheDocument()
      expect(await panel().findByText('2 files')).toBeInTheDocument()
      expect(CompareService.GetChangedFiles).toHaveBeenCalledWith(REPO, sha(0), sha(3))
      expect(selected()).toEqual(['Third', 'Second', 'First'])
      expect(onSelectedShaChange).toHaveBeenLastCalledWith(sha(3), sha(1))

      await userEvent.click(row(/^Third/))
      expect(await screen.findByText('Commit detail')).toBeInTheDocument()
      expect(selected()).toEqual(['Third'])
      expect(onSelectedShaChange).toHaveBeenLastCalledWith(sha(3), null)
    })

    it('are selected from the keyboard, and let go when closed', async () => {
      await setUp()
      await userEvent.click(row(/^Third/))
      act(() => row(/^Third/).focus())
      await userEvent.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}')
      expect(await panel().findByText('2 commits')).toBeInTheDocument()
      expect(row(/^Second/)).toHaveFocus()
      expect(selected()).toEqual(['Third', 'Second'])

      await userEvent.keyboard('{Shift>}{ArrowUp}{/Shift}')
      expect(await panel().findByText(/on separate branches/)).toBeInTheDocument()
      expect(selected()).toEqual(['Third', 'Elsewhere'])
      expect(panel().queryByText('Changed files')).not.toBeInTheDocument()

      await userEvent.click(panel().getByRole('button', { name: 'Close commit detail' }))
      expect(screen.queryByRole('region', { name: 'Selected commits' })).not.toBeInTheDocument()
      expect(screen.queryAllByRole('row', { selected: true })).toEqual([])
    })

    it('start at the row left when none is selected, and go to the last row at once', async () => {
      const onSelectedShaChange = vi.fn()
      await setUp({ onSelectedShaChange })
      act(() => row(/^Third/).focus())
      await userEvent.keyboard('{Shift>}{End}{/Shift}')
      expect(await screen.findByText('3 commits')).toBeInTheDocument()
      expect(selected()).toEqual(['Third', 'Second', 'First'])

      await userEvent.keyboard('{Shift>}{Home}{/Shift}')
      expect(await screen.findByText('Commit detail')).toBeInTheDocument()
      expect(selected()).toEqual(['Third'])
      await userEvent.click(screen.getByRole('button', { name: 'Close commit detail' }))
      expect(onSelectedShaChange).toHaveBeenLastCalledWith(null, null)
    })

    it('are let go when either end leaves the list', async () => {
      await setUp({ initialSelectedSha: sha(1), initialRangeEnd: sha(3) })
      await panel().findByText('3 commits')
      vi.mocked(HistoryService.GetHistory).mockResolvedValue([other, two, one])
      fireEvent.change(screen.getByRole('textbox', { name: 'Author filter' }), { target: { value: 'ada' } })
      await vi.waitFor(() => expect(screen.queryByRole('row', { name: /^Third/ })).not.toBeInTheDocument())
      expect(await screen.findByText('Commit detail')).toBeInTheDocument()
      expect(selected()).toEqual(['First'])
    })

    it('open with one diff for each file, renamed ones by both names', async () => {
      await setUp({ initialSelectedSha: sha(1), initialRangeEnd: sha(3) })
      vi.mocked(DiffService.GetRenameDiff).mockResolvedValue(new FileDiff({ hunks: [] }))
      vi.mocked(DiffService.GetRefDiff).mockResolvedValue(new FileDiff({ hunks: [] }))
      await userEvent.click(await panel().findByRole('button', { name: /new\.ts/ }))
      expect(await screen.findByText('1111111…3333333', { selector: '.commit-file-diff-sha' })).toBeInTheDocument()
      expect(DiffService.GetRenameDiff).toHaveBeenCalledWith(REPO, 'old.ts', 'new.ts', sha(0), sha(3), false, false)
      await userEvent.click(panel().getByRole('button', { name: /same\.ts/ }))
      expect(DiffService.GetRefDiff).toHaveBeenCalledWith(REPO, 'same.ts', sha(0), sha(3), false, false)
    })

    it('open the other end of a move in the same range', async () => {
      Element.prototype.scrollIntoView = vi.fn()
      await setUp({ initialSelectedSha: sha(1), initialRangeEnd: sha(3) })
      const moved = (path: string, origPath: string) => ({ path, origPath, line: 1 })
      vi.mocked(DiffService.GetMoves).mockResolvedValue(
        new Report({
          moved: 1,
          blocks: [
            {
              from: moved('new.ts', 'old.ts'),
              to: moved('same.ts', ''),
              runs: [{ from: 1, to: 1, lines: 1 }],
              moved: 1,
              changed: 0,
            },
          ],
        }),
      )
      const line = { content: 'x', moved: false, inOurs: false, inTheirs: false }
      vi.mocked(DiffService.GetRefDiff).mockResolvedValue(
        new FileDiff({
          hunks: [{ header: '@@', raw: '', lines: [{ ...line, kind: 'added', oldLine: 0, newLine: 1 }] }],
        }),
      )
      vi.mocked(DiffService.GetRenameDiff).mockResolvedValue(
        new FileDiff({
          hunks: [{ header: '@@', raw: '', lines: [{ ...line, kind: 'removed', oldLine: 1, newLine: 0 }] }],
        }),
      )
      await userEvent.click(await panel().findByRole('button', { name: /same\.ts/ }))
      await userEvent.click(await screen.findByRole('button', { name: 'Moved from new.ts, old line 1' }))
      expect(DiffService.GetMoves).toHaveBeenCalledWith(REPO, sha(0), sha(3))
      expect(DiffService.GetRenameDiff).toHaveBeenCalledWith(REPO, 'old.ts', 'new.ts', sha(0), sha(3), false, false)
      expect(await screen.findByRole('button', { name: 'Moved to same.ts, line 1' })).toBeInTheDocument()
    })

    it('offer only what suits several in the menu of a row among them', async () => {
      await setUp({ initialSelectedSha: sha(3), initialRangeEnd: sha(1) })
      await panel().findByText('3 commits')
      const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue()
      fireEvent.contextMenu(row(/^Second/))
      expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual([
        'Cherry-pick 3 commits',
        'Revert 3 commits',
        'Copy hashes',
      ])
      await userEvent.click(screen.getByRole('menuitem', { name: 'Copy hashes' }))
      expect(writeText).toHaveBeenCalledWith([sha(3), sha(2), sha(1)].join('\n'))

      fireEvent.contextMenu(row(/^Elsewhere/))
      expect(screen.getByRole('menuitem', { name: 'Cherry-pick' })).toBeInTheDocument()
      expect(selected()).toEqual(['Elsewhere'])
    })

    it('have no menu while a longer range is read, and stay selected', async () => {
      await setUp({ initialSelectedSha: sha(3), initialRangeEnd: sha(2) })
      await panel().findByText('2 commits')
      vi.mocked(HistoryService.GetCommitRange).mockReturnValue(new Promise(() => {}) as never)
      fireEvent.click(row(/^First/), { shiftKey: true })
      fireEvent.contextMenu(row(/^Second/))
      expect(screen.queryByRole('menuitem')).not.toBeInTheDocument()
      expect(selected()).toEqual(['Third', 'Second', 'First'])
    })
  })

  it("shows a file's diff in place of the graph, with a way back", async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([new ChangedFile({ status: 'M', path: 'src/app.ts' })])
    vi.mocked(DiffService.GetRefDiff).mockResolvedValue(new FileDiff({ binary: true }))
    renderHistory()

    await userEvent.click(await screen.findByRole('row', { name: /Fix login redirect/ }))
    await userEvent.click(await screen.findByRole('button', { name: /src\/app\.ts/ }))

    expect(await screen.findByText('Binary file changed.')).toBeInTheDocument()
    expect(DiffService.GetRefDiff).toHaveBeenCalledWith(
      REPO,
      'src/app.ts',
      'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
      'b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1',
      false,
      false,
    )
    expect(screen.queryByPlaceholderText('Search commits, authors, hashes…')).not.toBeInTheDocument()
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    expect(document.querySelector('.history-inspector')).not.toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'History' }))
    expect(screen.getByPlaceholderText('Search commits')).toBeInTheDocument()
  })

  it("counts the branch's review threads on the commit's files, as they are at that commit", async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    vi.mocked(HistoryService.GetChangedFiles).mockResolvedValue([new ChangedFile({ status: 'M', path: 'src/app.ts' })])
    vi.mocked(HostService.ReviewThreadsAt).mockResolvedValue(
      new ReviewThreads({
        enabled: true,
        number: 7,
        threads: [new ReviewThread({ id: 't1', path: 'src/app.ts', line: 3 })],
        unresolved: { 'src/app.ts': 1 },
        total: 1,
      }),
    )
    renderHistory()

    await userEvent.click(await screen.findByRole('row', { name: /Fix login redirect/ }))

    expect(await screen.findByTitle('1 unresolved review thread')).toBeInTheDocument()
    expect(HostService.ReviewThreadsAt).toHaveBeenCalledWith(REPO, 'b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1')
  })

  it('opens a resizable inspector with the commit actions, and says how many commits there are', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    renderHistory()

    await userEvent.click(await screen.findByRole('row', { name: /Initial commit/ }))

    expect(screen.getByRole('separator', { name: 'Resize commit detail' })).toBeInTheDocument()
    const inspector = document.querySelector<HTMLElement>('.history-inspector')!
    expect(within(inspector).getByRole('button', { name: 'Check out' })).toBeInTheDocument()
    expect(await screen.findByText('2 commits · stashes hidden')).toBeInTheDocument()
  })

  it('offers Open on host for a commit when a remote points at a host', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    vi.mocked(RemoteService.HostLinks).mockResolvedValue(new Links({ commit: 'https://github.com/o/r/commit/' }))
    vi.mocked(PlatformService.OpenWebPage).mockResolvedValue()
    renderHistory()
    const user = userEvent.setup()

    ;(await screen.findByRole('row', { name: /Initial commit/ })).focus()
    await user.keyboard('{Shift>}{F10}{/Shift}')
    const menu = await vi.waitFor(() => document.querySelector<HTMLElement>('.context-menu')!)
    await user.click(within(menu).getByRole('menuitem', { name: 'Open on host' }))

    expect(PlatformService.OpenWebPage).toHaveBeenCalledWith(
      expect.stringMatching(/^https:\/\/github.com\/o\/r\/commit\/[0-9a-f]+$/),
    )
  })

  it('keeps the toolbar when a typed filter matches nothing, and clears it', async () => {
    vi.mocked(HistoryService.GetHistory).mockImplementation(
      (_repo, _skip, _limit, filter) => Promise.resolve(filter.author ? [] : history) as never,
    )
    renderHistory()
    await screen.findByRole('row', { name: /Initial commit/ })

    await userEvent.type(screen.getByRole('searchbox'), 'author:nobody')
    expect(await screen.findByText('author:nobody')).toBeInTheDocument()
    expect(screen.getByText(/No commits match/)).toBeInTheDocument()
    expect(screen.getByRole('searchbox')).toHaveValue('author:nobody')

    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect(screen.getByRole('searchbox')).toHaveValue('')
    expect(await screen.findByRole('row', { name: /Initial commit/ })).toBeInTheDocument()
  })

  it('counts the rows a search leaves', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    renderHistory()
    await screen.findByRole('row', { name: /Initial commit/ })
    await userEvent.type(screen.getByRole('searchbox'), 'login')
    expect(await screen.findByText('1 commit · stashes hidden')).toBeInTheDocument()
  })

  it('says a repository has no commits, without a toolbar', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([])
    renderHistory()
    expect(await screen.findByText('No commits.')).toBeInTheDocument()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  it('shows why history could not load', async () => {
    vi.mocked(HistoryService.GetHistory).mockRejectedValue(new Error('Not a git repository.'))
    renderHistory()

    expect(await screen.findByText('Could not load history: Not a git repository.')).toBeInTheDocument()
  })
  describe('Conventional Commits', () => {
    const typed = [commit('c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2', 'feat(history): filter by type', [])]

    it('mutes the type prefix and filters by type', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(typed)
      renderHistory({ conventional: true })

      const prefix = await screen.findByText('feat(history):', { exact: false, selector: '.commit-subject-type' })
      expect(prefix.parentElement).toHaveTextContent('feat(history): filter by type')

      await userEvent.click(screen.getByText('Filters'))
      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Type filter' }), 'Breaking changes')
      expect(screen.getByText('Filters').closest('summary')).toHaveAttribute('aria-label', 'Filters, 1 on')
      expect(HistoryService.GetHistory).toHaveBeenLastCalledWith(
        REPO,
        expect.any(Number),
        0,
        expect.objectContaining({ type: '!' }),
      )
    })

    it('shows plain subjects and no type filter without the format', async () => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(typed)
      renderHistory()

      await screen.findByText('feat(history): filter by type')
      expect(document.querySelector('.commit-subject-type')).toBeNull()
      await userEvent.click(screen.getByText('Filters'))
      expect(screen.queryByRole('combobox', { name: 'Type filter' })).toBeNull()
      expect(screen.getByRole('combobox', { name: 'Date filter' })).toBeInTheDocument()
    })
  })
})

describe('HistoryView branch filter', () => {
  const localBranches = (...names: string[]) =>
    vi.mocked(BranchService.ListLocal).mockResolvedValue(names.map((name) => ({ name }) as BranchInfo))
  const loadedRefs = () => vi.mocked(HistoryService.GetHistory).mock.calls.map(([, , , filter]) => filter.ref)

  it('reads through the branch shown, or the current one for all branches', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    localBranches('main', 'feature')
    const readThrough = vi.fn()
    renderWithDialogs(
      <ReadThroughContext.Provider value={readThrough}>
        <HistoryView repoPath={REPO} currentBranch="main" />
      </ReadThroughContext.Provider>,
    )
    const select = await screen.findByRole('combobox', { name: 'Branch filter' })
    expect(select).toHaveValue('--all')
    expect(screen.getByRole('button', { name: 'Read through main' })).toBeEnabled()
    await screen.findByRole('option', { name: 'feature' })
    await userEvent.selectOptions(select, 'feature')
    await userEvent.click(screen.getByRole('button', { name: 'Read through feature' }))
    expect(readThrough).toHaveBeenCalledWith({ ref: 'refs/heads/feature' })
    await userEvent.selectOptions(select, '')
    expect(screen.getByRole('button', { name: 'Read through main' })).toBeEnabled()
  })

  it.each(['a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0', 'origin/main'])(
    'has nothing to read through from %s, which is no local branch',
    async (initialRef) => {
      vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
      localBranches('main')
      renderHistory({ initialRef, currentBranch: 'main' })
      await screen.findByRole('option', { name: 'main' })
      expect(screen.getByRole('button', { name: 'Read through' })).toBeDisabled()
    },
  )

  it('has nothing to read through on a detached HEAD', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    localBranches('main')
    renderHistory()
    expect(await screen.findByRole('button', { name: 'Read through' })).toBeDisabled()
  })

  it('shows all branches by default, and reports a change to the filter', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    localBranches('main', 'feature')
    const onRefChange = vi.fn()
    renderHistory({ onRefChange })

    const select = await screen.findByRole('combobox', { name: 'Branch filter' })
    expect(select).toHaveValue('--all')
    await vi.waitFor(() => expect(loadedRefs()).toContain('--all'))

    await screen.findByRole('option', { name: 'feature' })
    await userEvent.selectOptions(select, 'feature')
    expect(onRefChange).toHaveBeenCalledWith('feature')
  })

  it('falls back to all branches when the saved branch no longer exists', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    localBranches('main')
    renderHistory({ defaultRef: 'deleted-branch' })

    await vi.waitFor(() => expect(screen.getByRole('combobox', { name: 'Branch filter' })).toHaveValue('--all'))
  })

  it('keeps a saved branch that still exists', async () => {
    vi.mocked(HistoryService.GetHistory).mockResolvedValue(history)
    localBranches('main', 'feature')
    renderHistory({ defaultRef: 'feature' })

    await screen.findByRole('option', { name: 'feature' })
    expect(screen.getByRole('combobox', { name: 'Branch filter' })).toHaveValue('feature')
  })

  it('jumps from the overview strip, loading the rows down to the commit first', async () => {
    const commitAt = (i: number) => commit(`sha${i}`, `Commit ${i}`, [`sha${i + 1}`])
    vi.mocked(HistoryService.GetHistory).mockImplementation(((_repo: string, limit: number, skip: number) =>
      Promise.resolve(Array.from({ length: Math.min(limit, 500 - skip) }, (_, i) => commitAt(skip + i)))) as never)
    vi.mocked(HistoryService.GetHistoryOverview).mockResolvedValue({
      days: [
        { date: '2020-01-01T00:00:00Z', commits: 100, firstRow: 450 },
        { date: '2026-01-01T00:00:00Z', commits: 400, firstRow: 0 },
      ],
      markers: [],
    })
    renderHistory()

    const strip = await screen.findByRole('slider', { name: 'Commit activity' })
    vi.spyOn(strip, 'getBoundingClientRect').mockReturnValue({ left: 0 } as DOMRect)
    const scroller = document.querySelector('.history-scroll') as HTMLElement
    const scrollTo = vi.fn()
    scroller.scrollTo = scrollTo
    Object.defineProperty(scroller, 'scrollHeight', { value: 100000 })

    fireEvent.click(strip, { clientX: 0 })

    await vi.waitFor(() => expect(HistoryService.GetHistory).toHaveBeenCalledWith(REPO, 450, 200, expect.anything()))
    await vi.waitFor(() => expect(scrollTo).toHaveBeenCalled())
    expect(scrollTo.mock.lastCall?.[0].top).toBe(450 * 32)
  })
})

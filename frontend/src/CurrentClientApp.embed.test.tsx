import { createRef } from 'react'
import { System } from '@wailsio/runtime'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BlameService,
  BranchService,
  CommitInfo,
  GitService,
  GraphNode,
  HistoryService,
  HostService,
  OpenRequestInfo,
  ReadThroughService,
  RemoteService,
  RepositoryService,
  SettingsService,
  StatusService,
  WorktreeService,
  type OpenTabsInfo,
  type Settings,
} from '@current-client-bindings/app'
import { giveElementsLayout } from './test/bindings'
import CurrentClientApp, { type CurrentClientAppHandle } from './CurrentClientApp'

vi.mock('@wailsio/runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('@wailsio/runtime')>()
  return { ...runtime, System: { ...runtime.System, IsMac: vi.fn(() => false) } }
})

function stubStartup(tabs: string[], focused = '') {
  vi.mocked(GitService.GetGitVersion).mockResolvedValue('2.53.0')
  vi.mocked(SettingsService.GetSettings).mockResolvedValue({ theme: 'dark' } as Settings)
  vi.mocked(RepositoryService.GetRecentRepositories).mockResolvedValue([])
  vi.mocked(RepositoryService.GetOpenTabs).mockResolvedValue({ tabs, focused } as OpenTabsInfo)
  vi.mocked(RepositoryService.GetTabSummaries).mockResolvedValue([])
  vi.mocked(RepositoryService.SetOpenTabs).mockResolvedValue()
  vi.mocked(RepositoryService.OpenRepository).mockImplementation(
    (path) => Promise.resolve(path) as ReturnType<typeof RepositoryService.OpenRepository>,
  )
  vi.mocked(HistoryService.FollowsConventionalCommits).mockResolvedValue(false)
}

const toggle = <button type="button">Friendly view</button>

beforeEach(() => giveElementsLayout())

describe('CurrentClientApp embedding', () => {
  it('shows the host accessory on the welcome screen and in the header', async () => {
    stubStartup([])
    const { rerender } = render(<CurrentClientApp headerAccessory={toggle} />)
    expect(await screen.findByRole('button', { name: 'Friendly view' })).toBeInTheDocument()

    rerender(<CurrentClientApp headerAccessory={toggle} activeRepoPath="/repos/app" />)
    await waitFor(() =>
      expect(document.querySelector('.header-bar')).toContainElement(screen.getByText('Friendly view')),
    )
  })

  it('opens the host repository instead of the saved tab and reports changes back', async () => {
    stubStartup(['/repos/a', '/repos/b'], '/repos/a')
    const onActiveRepoChange = vi.fn()
    const { rerender } = render(<CurrentClientApp activeRepoPath="/repos/b" onActiveRepoChange={onActiveRepoChange} />)

    await waitFor(() => expect(onActiveRepoChange).toHaveBeenLastCalledWith('/repos/b'))
    expect(RepositoryService.OpenRepository).not.toHaveBeenCalledWith('/repos/a')

    rerender(<CurrentClientApp activeRepoPath="/repos/a" onActiveRepoChange={onActiveRepoChange} />)
    await waitFor(() => expect(onActiveRepoChange).toHaveBeenLastCalledWith('/repos/a'))
  })

  it("leaves a Mac's own Ctrl keys to a text field, and shows the message a shortcut goes to", async () => {
    vi.mocked(System.IsMac).mockReturnValue(true)
    stubStartup(['/repos/app'], '/repos/app')
    vi.mocked(SettingsService.GetSettings).mockResolvedValue({ theme: 'dark', diffExpanded: true } as Settings)
    vi.mocked(SettingsService.SetDiffExpanded).mockResolvedValue()
    render(<CurrentClientApp />)
    await waitFor(() => expect(document.querySelector('.header-bar')).not.toBeNull())

    // fireEvent is false when the app took the key.
    expect(fireEvent.keyDown(document.body, { key: 'A', ctrlKey: true, shiftKey: true })).toBe(true)
    expect(fireEvent.keyDown(document.body, { key: 'A', metaKey: true, shiftKey: true })).toBe(false)
    expect(SettingsService.SetDiffExpanded).not.toHaveBeenCalled()
    expect(fireEvent.keyDown(document.body, { key: 'g', metaKey: true })).toBe(false)
    expect(SettingsService.SetDiffExpanded).toHaveBeenCalledWith(false)
  })

  it('opens a branch in History through the handle', async () => {
    stubStartup(['/repos/app'], '/repos/app')
    vi.mocked(HistoryService.ResolveCommit).mockResolvedValue('a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0')
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([])
    const handle = createRef<CurrentClientAppHandle>()
    render(<CurrentClientApp ref={handle} />)
    await waitFor(() => expect(RepositoryService.OpenRepository).toHaveBeenCalledWith('/repos/app'))
    await waitFor(() => expect(document.querySelector('.header-bar')).not.toBeNull())

    await handle.current!.openBranch('feature/login')

    expect(HistoryService.ResolveCommit).toHaveBeenCalledWith('/repos/app', 'feature/login')
    await waitFor(() =>
      expect(HistoryService.GetHistory).toHaveBeenCalledWith(
        '/repos/app',
        expect.any(Number),
        0,
        expect.objectContaining({ ref: 'feature/login' }),
      ),
    )
  })

  describe('from a terminal command', () => {
    const SHA = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0'
    const command = (view: string, target: string) =>
      vi
        .mocked(RepositoryService.TakeOpenRequests)
        .mockResolvedValueOnce([new OpenRequestInfo({ path: '/repos/b', confirm: false, problem: '', view, target })])

    beforeEach(() => {
      stubStartup(['/repos/a'], '/repos/a')
      vi.mocked(HistoryService.ResolveCommit).mockResolvedValue(SHA)
      vi.mocked(HistoryService.GetHistory).mockResolvedValue([])
      vi.mocked(BlameService.GetBlame).mockResolvedValue([])
      vi.mocked(ReadThroughService.Open).mockReturnValue(new Promise(() => {}) as never)
    })

    // A commit may be in no branch, so History starts at it whatever it showed last.
    it.each([
      ['a branch', 'history', 'refs/heads/topic', 'topic'],
      ['a commit', 'commit', SHA, SHA],
      ['the history', 'history', '', '--all'],
    ])('opens %s in History', async (_, view, target, ref) => {
      command(view, target)
      render(<CurrentClientApp />)
      await waitFor(() =>
        expect(HistoryService.GetHistory).toHaveBeenCalledWith(
          '/repos/b',
          expect.any(Number),
          0,
          expect.objectContaining({ ref }),
        ),
      )
      const inTheFirst = vi.mocked(HistoryService.GetHistory).mock.calls.filter(([path]) => path === '/repos/a')
      if (target) expect(inTheFirst.map(([, , , filter]) => filter.ref)).not.toContain(ref)
    })

    it.each([
      ['a branch', 'refs/remotes/origin/topic', { ref: 'refs/remotes/origin/topic' }, 'origin/topic'],
      ['what is checked out on no branch', '', { path: '/repos/b' }, 'b'],
    ])('opens %s in Handoff', async (_, target, read, name) => {
      vi.mocked(BranchService.ListLocal).mockResolvedValue([{ name: 'main' }] as never)
      command('handoff', target)
      render(<CurrentClientApp />)
      await waitFor(() =>
        expect(ReadThroughService.Open).toHaveBeenCalledWith('/repos/b', expect.objectContaining(read)),
      )
      await waitFor(() => expect(screen.getByRole('combobox', { name: 'Branch' })).toHaveDisplayValue(name))
    })

    it.each([
      ['blame', /blame/i],
      ['file-history', /history/i],
    ])('opens %s over the view, until another repository opens', async (view, name) => {
      command(view, 'src/a.ts')
      const { rerender } = render(<CurrentClientApp />)
      expect(await screen.findByRole('dialog', { name })).toHaveTextContent('src/a.ts')
      rerender(<CurrentClientApp activeRepoPath="/repos/a" />)
      await waitFor(() => expect(screen.queryByRole('dialog', { name })).toBeNull())
    })
  })

  it('opens a repository on Changes, the first view', async () => {
    stubStartup(['/repos/app'], '/repos/app')
    render(<CurrentClientApp />)
    const workingCopy = await screen.findByRole('button', { name: /^Changes/ })

    const views = [...document.querySelectorAll('.tab-bar button')].map((b) => b.textContent)
    expect(views).toEqual([expect.stringMatching(/^Changes/), 'History', 'Activity', 'Explore', 'Handoff', 'Releases'])
    expect(workingCopy).toHaveAttribute('aria-current', 'page')
  })

  it('shows both of two quick changes from outside the app', async () => {
    stubStartup(['/repos/app'], '/repos/app')
    const status = { current: 'secret', upstream: '', ahead: 0, behind: 0 }
    const branch = (keptLocal: boolean) =>
      vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ ...status, keptLocal } as never)
    branch(true)
    render(<CurrentClientApp />)
    const mark = () => document.querySelector('.header-bar-repo')?.getAttribute('title')
    await waitFor(() => expect(mark()).toMatch(/^Kept local/))
    const runtime = (window as unknown as { _wails: { dispatchWailsEvent: (event: object) => void } })._wails
    const changed = () =>
      act(async () =>
        runtime.dispatchWailsEvent({ name: 'repo:files-changed', data: { repoPath: '/repos/app', refChanged: true } }),
      )
    branch(false)
    await changed()
    await waitFor(() => expect(mark()).toBeNull())
    branch(true)
    await changed()
    await waitFor(() => expect(mark()).toMatch(/^Kept local/))
  })

  it("opens another worktree on Changes from its row in History, and shows none when they're off", async () => {
    stubStartup(['/repos/app'], '/repos/app')
    const sha = 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0'
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([
      new CommitInfo({ sha, parentShas: [], subject: 'First', authorName: 'Ada', date: '2026-11-01T10:00:00Z' }),
    ])
    vi.mocked(HistoryService.ComputeGraphLayout).mockImplementation(
      (refs) => Promise.resolve(refs.map((r) => new GraphNode({ sha: r.sha, lane: 0, parentLanes: [] }))) as never,
    )
    vi.mocked(WorktreeService.OtherChanges).mockResolvedValue([
      { path: '/repos/review', branch: 'review', head: sha, changed: 2 },
    ])
    const { unmount } = render(<CurrentClientApp />)
    await userEvent.click(await screen.findByRole('button', { name: 'History' }))
    await userEvent.click(await screen.findByRole('row', { name: /^review, 2 uncommitted files/ }))

    await waitFor(() => expect(RepositoryService.OpenRepository).toHaveBeenLastCalledWith('/repos/review'))
    await waitFor(() =>
      expect(screen.getByRole('button', { name: /^Changes/ })).toHaveAttribute('aria-current', 'page'),
    )
    unmount()

    stubStartup(['/repos/app'], '/repos/app')
    vi.mocked(SettingsService.GetSettings).mockResolvedValue({ theme: 'dark', historyHideWorktrees: true } as Settings)
    vi.mocked(WorktreeService.OtherChanges).mockClear()
    render(<CurrentClientApp />)
    await userEvent.click(await screen.findByRole('button', { name: 'History' }))
    await screen.findByRole('row', { name: /^First/ })
    // Longer than the wait before the first read.
    await act(() => new Promise((resolve) => setTimeout(resolve, 400)))
    expect(WorktreeService.OtherChanges).not.toHaveBeenCalled()
  })

  it('leaves Explore out when the host app hides it', async () => {
    stubStartup(['/repos/app'], '/repos/app')
    render(<CurrentClientApp hideExplore />)
    await screen.findByRole('button', { name: /^Changes/ })
    expect(screen.queryByRole('button', { name: 'Explore' })).toBeNull()
  })

  it('does not reload a tab that is visited again with no new commits', async () => {
    stubStartup(['/repos/app'], '/repos/app')
    vi.mocked(HistoryService.GetHistory).mockResolvedValue([])
    render(<CurrentClientApp />)
    const historyTab = await screen.findByRole('button', { name: 'History' })

    await userEvent.click(historyTab)
    await waitFor(() => expect(HistoryService.GetHistory).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 50))
    // The sidebar's HEAD row reads one commit whenever it reappears; the list reads pages.
    const listLoads = () => vi.mocked(HistoryService.GetHistory).mock.calls.filter(([, limit]) => limit !== 1).length
    const loads = listLoads()

    await userEvent.click(screen.getByRole('button', { name: 'Activity' }))
    await userEvent.click(historyTab)
    await new Promise((resolve) => setTimeout(resolve, 50))

    expect(listLoads()).toBe(loads)
  })

  describe('while hidden', () => {
    const github = [{ hostname: 'github.com', provider: 'github', enabled: false, dismissed: false, managed: false }]

    it('opens no dialog, tells the host one waits, and asks once shown', async () => {
      stubStartup([])
      vi.mocked(HostService.Detect).mockResolvedValue(github as never)
      const onNeedsAttention = vi.fn()
      const host = (active: boolean, repoPath: string | null) => (
        <>
          <button type="button">The host's own view</button>
          <CurrentClientApp active={active} activeRepoPath={repoPath} onNeedsAttention={onNeedsAttention} />
        </>
      )
      const { rerender } = render(host(true, null))
      await screen.findByText('Current Client', { selector: 'h1' })
      // Hidden again, the host opens a repository on github.com.
      rerender(host(false, '/repos/app'))

      await waitFor(() => expect(onNeedsAttention).toHaveBeenCalled())
      expect(screen.queryByRole('alertdialog', { hidden: true })).toBeNull()
      expect(document.body.style.pointerEvents).not.toBe('none')
      expect(screen.getByRole('button', { name: "The host's own view" }).closest('[aria-hidden]')).toBeNull()

      rerender(host(true, '/repos/app'))
      expect(await screen.findByRole('alertdialog', { name: 'Turn on GitHub integration?' })).toBeInTheDocument()
    })

    it('asks nothing about a host when the host app asks in its own words', async () => {
      stubStartup(['/repos/app'], '/repos/app')
      vi.mocked(HostService.Detect).mockResolvedValue(github as never)
      render(<CurrentClientApp hostPrompt={false} />)
      await waitFor(() => expect(RepositoryService.OpenRepository).toHaveBeenCalledWith('/repos/app'))
      await waitFor(() => expect(document.querySelector('.header-bar')).not.toBeNull())
      await waitFor(() => expect(HostService.Detect).toHaveBeenCalled())
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(screen.queryByRole('alertdialog')).toBeNull()
    })
  })

  describe('hidden from the start', () => {
    afterEach(() => vi.useRealTimers())

    it('reads nothing for the screen, but restores, reports and fetches, then loads when first shown', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true })
      stubStartup(['/repos/app', '/repos/site'], '/repos/app')
      vi.mocked(SettingsService.GetSettings).mockResolvedValue({
        theme: 'dark',
        autoFetchIntervalMinutes: 5,
      } as Settings)
      vi.mocked(RemoteService.AutoFetchAll).mockResolvedValue()
      vi.mocked(BranchService.ListLocal).mockResolvedValue([])
      const onActiveRepoChange = vi.fn()
      const app = (active: boolean) => <CurrentClientApp active={active} onActiveRepoChange={onActiveRepoChange} />
      const { rerender } = render(app(false))

      await waitFor(() => expect(onActiveRepoChange).toHaveBeenLastCalledWith('/repos/app'))
      await act(() => vi.advanceTimersByTimeAsync(5 * 60 * 1000))
      expect(RemoteService.AutoFetchAll).toHaveBeenCalledWith('/repos/app')
      for (const read of [
        StatusService.GetStatus,
        BranchService.ListLocal,
        BranchService.CurrentBranchStatus,
        WorktreeService.List,
        RepositoryService.GetTabSummaries,
        RemoteService.LastFetchTime,
        RepositoryService.GetRepoSummaries,
      ]) {
        expect(read).not.toHaveBeenCalled()
      }

      rerender(app(true))
      await waitFor(() => expect(BranchService.ListLocal).toHaveBeenCalledWith('/repos/app'))
      await waitFor(() => expect(RepositoryService.GetTabSummaries).toHaveBeenCalledWith(['/repos/site']))
      expect(StatusService.GetStatus).toHaveBeenCalledWith('/repos/app')

      const reads = vi.mocked(BranchService.ListLocal).mock.calls.length
      rerender(app(false))
      rerender(app(true))
      await act(() => vi.advanceTimersByTimeAsync(100))
      expect(vi.mocked(BranchService.ListLocal).mock.calls.length).toBe(reads)
    })
  })

  it('opens the new-branch form from the keyboard, in any view', async () => {
    Element.prototype.scrollIntoView = vi.fn()
    stubStartup(['/repos/app'], '/repos/app')
    render(<CurrentClientApp />)
    await userEvent.click(await screen.findByRole('button', { name: 'Releases' }))
    await userEvent.keyboard('{Control>}{Shift>}B{/Shift}{/Control}')
    expect(await screen.findByPlaceholderText('New branch name')).toBeInTheDocument()
  })
})

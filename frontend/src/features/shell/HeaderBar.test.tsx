import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import {
  BranchService,
  IdentityService,
  RemoteService,
  RepositoryService,
  SettingsService,
} from '@current-client-bindings/app'
import type { useRepositoryLifecycle } from '../repositories/useRepositoryLifecycle'
import IdentityPrompt from '../working-copy/IdentityPrompt'
import HeaderBar from './HeaderBar'
import { renderWithDialogs } from '../../test/render'
import { REPO } from '../../test/factories'

const repo = {
  tabs: [REPO],
  tabSummaries: {},
  recentRepos: [],
  openRecent: vi.fn(),
  closeTab: vi.fn(),
  reorderTabs: vi.fn(),
} as unknown as ReturnType<typeof useRepositoryLifecycle>

function renderHeader(overrides: Partial<Parameters<typeof HeaderBar>[0]> = {}) {
  const handlers = {
    onPull: vi.fn(),
    onPullMerge: vi.fn(),
    onPullRebase: vi.fn(),
    onPush: vi.fn(),
    onForcePush: vi.fn(),
    onPushTags: vi.fn(),
    onPushSetUpstream: vi.fn(),
  }
  renderWithDialogs(
    <HeaderBar
      repoPath={REPO}
      repoVersion={0}
      lastFetchedAt={new Date(Date.now() - 26 * 60 * 1000)}
      pruneOnFetch={false}
      repo={repo}
      dirty={false}
      workspaceActions={[]}
      onOpenSettings={vi.fn()}
      onOpenCommit={vi.fn()}
      syncing={false}
      {...handlers}
      {...overrides}
    />,
  )
  return handlers
}

const menu = () => vi.waitFor(() => document.querySelector<HTMLElement>('.context-menu')!)

beforeEach(() => {
  vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', ahead: 2, behind: 1 } as never)
})

describe('HeaderBar Go to anything keys', () => {
  const palette = () => screen.queryByRole('dialog', { name: 'Go to anything' })

  beforeEach(() => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
    Element.prototype.scrollIntoView = vi.fn()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('opens and closes with the same key, and also takes the editor keys', async () => {
    renderHeader()

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    expect(await screen.findByRole('dialog', { name: 'Go to anything' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true })
    await waitFor(() => expect(palette()).not.toBeInTheDocument())

    fireEvent.keyDown(window, { key: 'P', ctrlKey: true, shiftKey: true })
    expect(await screen.findByRole('dialog', { name: 'Go to anything' })).toBeInTheDocument()
    fireEvent.keyDown(window, { key: 'p', ctrlKey: true })
    await waitFor(() => expect(palette()).not.toBeInTheDocument())
  })

  it('leaves Ctrl+Shift+K to Push', async () => {
    const onPush = vi.fn()
    renderHeader({ onPush })

    fireEvent.keyDown(window, { key: 'K', ctrlKey: true, shiftKey: true })
    await waitFor(() => expect(onPush).toHaveBeenCalled())
    expect(palette()).not.toBeInTheDocument()
  })
})

describe('HeaderBar undo shortcut', () => {
  it('undoes the last operation on Ctrl+Shift+Z', async () => {
    const onUndo = vi.fn()
    renderHeader({ onUndo })

    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(onUndo).toHaveBeenCalled()
  })

  it('does nothing on Ctrl+Shift+Z while a merge is under way', () => {
    const onUndo = vi.fn()
    renderHeader({ onUndo, operation: 'merge' })

    fireEvent.keyDown(window, { key: 'Z', ctrlKey: true, shiftKey: true })
    expect(onUndo).not.toHaveBeenCalled()
  })

  it('leaves Ctrl+Shift+Z to a text field, where it redoes the typing', () => {
    const onUndo = vi.fn()
    renderHeader({ onUndo })
    const field = document.body.appendChild(document.createElement('textarea'))
    onTestFinished(() => field.remove())

    const event = new KeyboardEvent('keydown', {
      key: 'Z',
      ctrlKey: true,
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    })
    field.dispatchEvent(event)

    expect(onUndo).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })
})

describe('HeaderBar repository tabs', () => {
  it('closes the current tab and another through onCloseTab, which checks for running shells', async () => {
    const onCloseTab = vi.fn()
    renderHeader({ repo: { ...repo, tabs: [REPO, '/repos/lib'] }, onCloseTab })

    await userEvent.click(screen.getByRole('button', { name: 'Close app' }))
    expect(onCloseTab).toHaveBeenCalledWith(REPO)
    await userEvent.click(screen.getByRole('button', { name: 'Close lib' }))
    expect(onCloseTab).toHaveBeenCalledWith('/repos/lib')
    expect(repo.closeTab).not.toHaveBeenCalled()
  })
})

describe('HeaderBar sync cluster', () => {
  it('shows Fetch, Pull and Push with their counts, each with a menu, and no Prune checkbox', async () => {
    renderHeader()

    const cluster = document.querySelector('.header-bar-sync-cluster')!
    await vi.waitFor(() => expect(cluster).toHaveTextContent('FetchPull 1Push 2'))
    expect(screen.queryByRole('checkbox', { name: 'Prune' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Fetch' })).toHaveAttribute(
      'title',
      'Fetched 26m ago. Fetch (Ctrl Shift T)',
    )
    expect(screen.queryByText(/fetched 26m ago/)).not.toBeInTheDocument()
  })

  it('colors Pull only while behind and Push only while ahead, on both segments', async () => {
    renderHeader()
    await screen.findByRole('button', { name: 'Pull 1' })
    for (const name of ['Pull 1', 'Pull options', 'Push 2', 'Push options']) {
      expect(screen.getByRole('button', { name })).toHaveClass('header-bar-sync-due')
    }
    expect(screen.getByRole('button', { name: 'Fetch' })).not.toHaveClass('header-bar-sync-due')
    cleanup()

    vi.mocked(BranchService.CurrentBranchStatus).mockResolvedValue({ current: 'main', ahead: 0, behind: 1 } as never)
    renderHeader()
    await screen.findByRole('button', { name: 'Pull 1' })
    expect(screen.getByRole('button', { name: 'Pull options' })).toHaveClass('header-bar-sync-due')
    expect(screen.getByRole('button', { name: 'Push' })).not.toHaveClass('header-bar-sync-due')
    expect(screen.getByRole('button', { name: 'Push options' })).not.toHaveClass('header-bar-sync-due')
  })

  it('opens a chevron’s menu with its right edge at the chevron’s right edge', async () => {
    const rect = { left: 500, right: 540, top: 10, bottom: 30, width: 40, height: 20 }
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ ...rect, x: 500, y: 10, toJSON: () => rect })
    renderHeader()
    await userEvent.click(await screen.findByRole('button', { name: 'Push options' }))
    const items = await menu()
    expect(items.style.left).toBe(`${540 - 40}px`)
  })

  it('says a fetch failed in two words, with the sentence and the Git output behind them', async () => {
    vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin' }] as never)
    vi.mocked(RemoteService.Fetch).mockRejectedValue(
      Object.assign(new Error('Can’t reach the remote host. Check the network connection.'), {
        cause: { Command: 'git fetch origin', ExitCode: 128, Detail: 'fatal: unable to access' },
      }),
    )
    renderHeader()
    await userEvent.click(screen.getByRole('button', { name: 'Fetch' }))
    const details = (await screen.findByText('Fetch failed')).closest('details')
    expect(details).not.toHaveAttribute('open')
    expect(details).toHaveTextContent('Can’t reach the remote host. Check the network connection.')
    expect(screen.getByText(/git fetch origin/, { selector: 'pre' })).toHaveTextContent('exit 128')
  })

  it('fetches origin from the button, and prunes or fetches every remote from the menu', async () => {
    vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin' }] as never)
    vi.mocked(RemoteService.Fetch).mockResolvedValue()
    vi.mocked(RemoteService.FetchPrune).mockResolvedValue()
    vi.mocked(RemoteService.FetchAll).mockResolvedValue()
    renderHeader()

    await userEvent.click(screen.getByRole('button', { name: 'Fetch' }))
    await vi.waitFor(() => expect(RemoteService.Fetch).toHaveBeenCalledWith(REPO, 'origin', null))

    await userEvent.click(screen.getByRole('button', { name: 'Fetch options' }))
    expect([...(await menu()).querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Fetch and prune',
      'Fetch all remotes',
    ])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Fetch and prune' }))
    await vi.waitFor(() => expect(RemoteService.FetchPrune).toHaveBeenCalledWith(REPO, 'origin', null))

    await userEvent.click(screen.getByRole('button', { name: 'Fetch options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Fetch all remotes' }))
    await vi.waitFor(() => expect(RemoteService.FetchAll).toHaveBeenCalledWith(REPO, null))
  })

  it('offers tags, upstream and force-push from the Push menu', async () => {
    const handlers = renderHeader()

    await userEvent.click(screen.getByRole('button', { name: 'Push options' }))
    const items = await menu()
    expect([...items.querySelectorAll('button')].map((b) => b.textContent)).toEqual([
      'Push tags',
      'Set upstream…',
      'Force-push (with lease)…',
    ])
    expect(within(items).getByRole('menuitem', { name: 'Force-push (with lease)…' })).toHaveClass(
      'context-menu-item-destructive',
    )
    await userEvent.click(within(items).getByRole('menuitem', { name: 'Push tags' }))
    expect(handlers.onPushTags).toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Push options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Set upstream…' }))
    expect(handlers.onPushSetUpstream).toHaveBeenCalled()
  })

  it('pulls, rebasing on shift-click, and merges or rebases from the menu', async () => {
    const handlers = renderHeader()
    const user = userEvent.setup()

    await user.click(screen.getByRole('button', { name: /^Pull( [0-9]+)?$/ }))
    expect(handlers.onPull).toHaveBeenCalled()
    await user.keyboard('{Shift>}')
    await user.click(screen.getByRole('button', { name: /^Pull( [0-9]+)?$/ }))
    await user.keyboard('{/Shift}')
    expect(handlers.onPullRebase).toHaveBeenCalledTimes(1)

    await user.click(screen.getByRole('button', { name: 'Pull options' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Pull (merge)' }))
    expect(handlers.onPullMerge).toHaveBeenCalled()
  })
})

describe('HeaderBar during a merge', () => {
  it('badges the repository chip with the operation', async () => {
    renderHeader({ operation: 'merge' })

    expect(await screen.findByText('merging')).toHaveClass('header-bar-mode')
  })
})

describe('HeaderBar sync cluster during a merge', () => {
  it('disables Fetch, Pull and Push with the reason', async () => {
    renderHeader({ operation: 'merge' })

    const fetch = screen.getByRole('button', { name: 'Fetch' })
    // Still reached by keyboard, for the reason.
    expect(fetch).toHaveAttribute('aria-disabled', 'true')
    expect(fetch).toBeEnabled()
    expect(fetch).toHaveAttribute('title', 'Finish the merge first')
    expect(screen.getByRole('button', { name: 'Push options' })).toHaveAttribute('aria-disabled', 'true')
    // Blue is for something that can be done now.
    expect(await screen.findByRole('button', { name: 'Push 2' })).not.toHaveClass('header-bar-sync-due')
  })
})

describe('HeaderBar repository pane', () => {
  it('switches between recent repositories and opens the dialog for anything else', async () => {
    vi.mocked(RepositoryService.GetRepoSummaries).mockResolvedValue([])
    renderHeader()

    await userEvent.click(screen.getByText('app', { selector: '.header-bar-repo-name' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Open another…' }))

    expect(await screen.findByRole('dialog', { name: 'Open repository' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Clone' })).toBeInTheDocument()
  })

  it('closes on Escape from its branch filter, back to the tab that opened it', async () => {
    renderHeader()
    const tab = screen.getByText('app', { selector: '.header-bar-repo-name' }).closest('summary')!
    await userEvent.click(await within(tab).findByText('main'))
    expect(await screen.findByRole('textbox', { name: 'Filter branches' })).toHaveFocus()

    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('textbox', { name: 'Filter branches' })).not.toBeInTheDocument()
    expect(tab).toHaveFocus()
  })
})

describe('HeaderBar user menu', () => {
  const labels = async () => [...(await menu()).querySelectorAll('button')].map((b) => b.textContent)
  const ada = (color: string) => ({ name: 'Ada', email: 'ada@example.com', initials: 'AD', color }) as never

  it('opens Settings and the guide, and the Inbox from its own button with its count', async () => {
    const handlers = { onOpenInbox: vi.fn(), onOpenSettings: vi.fn(), onOpenGuide: vi.fn() }
    renderHeader({ ...handlers, inboxUnseen: 3 })
    const inbox = screen.getByRole('button', { name: 'Inbox, 3 new' })
    expect(inbox).toHaveTextContent('3')
    await userEvent.click(inbox)
    expect(handlers.onOpenInbox).toHaveBeenCalledOnce()

    const initials = screen.getByRole('button', { name: 'User menu' })

    for (const [item, opened] of [
      ['Settings', handlers.onOpenSettings],
      ['User guide', handlers.onOpenGuide],
    ] as const) {
      await userEvent.click(initials)
      await userEvent.click(await screen.findByRole('menuitem', { name: item }))
      expect(opened).toHaveBeenCalledOnce()
    }
  })

  it('leaves out what it can’t open: the guide, and a color for nobody', async () => {
    renderHeader({ onOpenInbox: vi.fn() })
    await userEvent.click(screen.getByRole('button', { name: 'User menu' }))
    expect(await labels()).toEqual(['Settings'])
  })

  it('closes on a second click', async () => {
    renderHeader()
    const initials = screen.getByRole('button', { name: 'User menu' })
    await userEvent.click(initials)
    await menu()
    await userEvent.click(initials)
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
  })

  it('shows an identity as soon as it is saved', async () => {
    vi.mocked(IdentityService.GetCurrentUser).mockResolvedValueOnce({
      name: '',
      email: '',
      initials: '?',
      color: '#111111',
    } as never)
    vi.mocked(IdentityService.SetGlobalUser).mockResolvedValue()
    renderHeader()
    await screen.findByText('?')

    vi.mocked(IdentityService.GetCurrentUser).mockResolvedValue(ada('#111111'))
    renderWithDialogs(
      <IdentityPrompt repoPath={REPO} initialName="Ada" initialEmail="ada@example.com" onSaved={vi.fn()} />,
    )
    await userEvent.click(screen.getByRole('button', { name: 'Save identity' }))
    expect(await screen.findByText('AD')).toBeInTheDocument()
  })

  it('changes and resets the badge color, and shows it at once', async () => {
    vi.mocked(IdentityService.GetCurrentUser)
      .mockResolvedValueOnce(ada('#111111'))
      .mockResolvedValueOnce(ada('#b4bd72'))
      .mockResolvedValueOnce(ada('#111111'))
    vi.mocked(IdentityService.SetIdentityColor).mockResolvedValue()
    vi.mocked(SettingsService.RemoveIdentityColorOverride).mockResolvedValue()
    renderHeader()
    const badge = await screen.findByText('AD')
    await userEvent.click(badge)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Badge color…' }))

    await userEvent.click(await screen.findByRole('button', { name: 'Olive' }))
    expect(IdentityService.SetIdentityColor).toHaveBeenCalledWith('Ada', 'ada@example.com', '#b4bd72')
    await waitFor(() => expect(badge).toHaveStyle({ background: 'var(--person-6)' }))
    expect(screen.getByRole('button', { name: 'Olive' })).toHaveAttribute('aria-pressed', 'true')

    await userEvent.click(screen.getByRole('button', { name: 'Reset' }))
    expect(SettingsService.RemoveIdentityColorOverride).toHaveBeenCalledWith('ada@example.com')
    await waitFor(() => expect(badge).toHaveStyle({ background: '#111111' }))
  })
})

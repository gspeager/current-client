import { useState } from 'react'
import { render, screen, within, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ClipboardCheck } from 'lucide-react'
import {
  BisectService,
  SettingsService,
  StatusService,
  BranchService,
  HistoryService,
  PatchService,
  PlatformService,
  RemoteService,
  ReflogService,
  TagService,
  UndoService,
  type UndoPlanInfo,
} from '@current-client-bindings/app'
import type { useRepositoryLifecycle } from '../repositories/useRepositoryLifecycle'
import type { useWorkingTree } from '../working-copy/useWorkingTree'
import NavPane from './NavPane'
import { createSidebarCommands } from '../../lib/sidebarCommands'
import QuickSwitchPalette from './QuickSwitchPalette'
import { useWorkspaceActions } from './useWorkspaceActions'
import { NotesContext } from '../notes/notes'
import { settingsGroups } from '../settings/SettingsPanel'
import { Launcher } from '@current-client-bindings/internal/platform'
import { renderWithDialogs } from '../../test/render'
import { REPO } from '../../test/factories'

const repo = { recentRepos: [], tabs: [REPO], openRecent: vi.fn() } as unknown as ReturnType<
  typeof useRepositoryLifecycle
>

const workingTree = {
  files: [],
  conflicted: [],
  staged: [],
  unstaged: [],
  error: null,
  loadStatus: vi.fn(),
} as unknown as ReturnType<typeof useWorkingTree>

interface ShellSpies {
  onBranchChanged?: () => void
  onOpenSettings?: (group?: string) => void
  onOpenCommit?: (sha: string, position: number) => void
  onReadiness?: () => void
  onBlameFile?: (path: string) => void
}

// The palette and the sidebar sharing one set of Workspace actions, as in App.
function Shell({
  onBranchChanged = vi.fn(),
  onOpenSettings = vi.fn(),
  onOpenCommit = vi.fn(),
  onReadiness = vi.fn(),
  onBlameFile = vi.fn(),
}: ShellSpies) {
  const [paletteOpen, setPaletteOpen] = useState(true)
  const workspace = useWorkspaceActions({
    onOpenTerminal: vi.fn(),
    repoPath: REPO,
    onBranchChanged,
    onOpenCommit: vi.fn(),
    onFailure: vi.fn(),
  })
  return (
    <>
      <NavPane
        commands={createSidebarCommands()}
        repoPath={REPO}
        repoVersion={0}
        workingTree={workingTree}
        workspaceActions={workspace.actions}
        workspaceFeedback={workspace.feedback}
        onDismissFeedback={workspace.dismissFeedback}
        onBranchChanged={onBranchChanged}
        onFetched={vi.fn()}
        onOpenWorktreeBoard={() => {}}
        addedWorktree={null}
        onWorktreeAdded={() => {}}
        onOpenRepository={vi.fn()}
        onOpenHeadCommit={vi.fn()}
        width={240}
        collapsed={false}
        onCollapsedChange={vi.fn()}
      />
      {paletteOpen && (
        <QuickSwitchPalette
          repoPath={REPO}
          repo={repo}
          onClose={() => setPaletteOpen(false)}
          workspaceActions={workspace.actions}
          actions={[
            {
              id: 'release-readiness',
              label: 'Release readiness',
              section: 'Release',
              icon: ClipboardCheck,
              keywords: ['release', 'version'],
              run: onReadiness,
            },
          ]}
          settingsGroups={settingsGroups(true)}
          onOpenSettings={onOpenSettings}
          onPull={vi.fn()}
          onPullMerge={vi.fn()}
          onPullRebase={vi.fn()}
          onPush={vi.fn()}
          onFetchAll={vi.fn()}
          onOpenFile={vi.fn()}
          onBlameFile={onBlameFile}
          onSearchFiles={vi.fn()}
          onOpenCommit={onOpenCommit}
        />
      )}
      {workspace.modals}
    </>
  )
}

function renderPalette(onBranchChanged?: () => void, spies: ShellSpies = {}) {
  renderWithDialogs(<Shell onBranchChanged={onBranchChanged} {...spies} />)
}

const palette = () => screen.getByRole('dialog', { name: 'Go to anything' })
const paletteAction = (name: string) => within(palette()).getByRole('option', { name })

beforeAll(() => {
  // cmdk measures its list and scrolls the selected item into view; jsdom has neither.
  window.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  Element.prototype.scrollIntoView = vi.fn()
})

describe('QuickSwitchPalette at rest', () => {
  it('lists the checked-out branch first, at most four local branches, and no settings until typed for', async () => {
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i']
    vi.mocked(BranchService.ListLocal).mockResolvedValue([
      ...names.map((name) => ({ name, current: false })),
      { name: 'main', current: true },
    ] as never)
    vi.mocked(BranchService.ListRemote).mockResolvedValue(['origin/zed'])
    vi.mocked(RemoteService.List).mockResolvedValue([{ name: 'origin', fetchUrl: 'git@example.com:g/r.git' }] as never)
    renderPalette()

    await within(palette()).findByRole('option', { name: 'main, current branch' })
    const branches = within(palette())
      .getAllByRole('option')
      .filter((o) => o.getAttribute('data-value')?.startsWith('branch:'))
    expect(branches).toHaveLength(4)
    expect(branches[0]).toHaveAccessibleName('main, current branch')
    expect(within(palette()).queryByRole('option', { name: /origin\/zed/ })).not.toBeInTheDocument()
    expect(within(palette()).queryByRole('option', { name: 'Settings: Appearance' })).not.toBeInTheDocument()

    await userEvent.type(screen.getByRole('combobox'), 'the')
    expect(await within(palette()).findByRole('option', { name: 'Settings: Appearance' })).toBeInTheDocument()
  })
})

describe('QuickSwitchPalette features', () => {
  const groupOf = (option: HTMLElement) =>
    option.closest('[cmdk-group]')?.querySelector('[cmdk-group-heading]')?.textContent

  it("groups the app's actions and finds them by a synonym", async () => {
    const onReadiness = vi.fn()
    renderPalette(undefined, { onReadiness })

    const readiness = paletteAction('Release readiness')
    expect(groupOf(readiness)).toContain('Release')
    expect(groupOf(paletteAction('Pull'))).toContain('Sync')
    expect(groupOf(paletteAction('Terminal panel'))).toContain('Tools')

    await userEvent.type(screen.getByRole('combobox'), 'rel')
    await userEvent.click(paletteAction('Release readiness'))
    expect(onReadiness).toHaveBeenCalled()
    expect(screen.queryByRole('dialog', { name: 'Go to anything' })).not.toBeInTheDocument()
  })

  it('opens Settings on the group a word belongs to', async () => {
    const onOpenSettings = vi.fn()
    renderPalette(undefined, { onOpenSettings })

    await userEvent.type(screen.getByRole('combobox'), 'jira')
    await userEvent.click(await within(palette()).findByRole('option', { name: 'Settings: Integrations' }))
    expect(onOpenSettings).toHaveBeenCalledWith('Integrations')
  })

  it('installs the terminal command from Settings, where it says where it writes', async () => {
    vi.mocked(PlatformService.TerminalCommand).mockResolvedValue(
      new Launcher({ path: '/Users/me/.local/bin/current-client' }),
    )
    const onOpenSettings = vi.fn()
    renderPalette(undefined, { onOpenSettings })

    await userEvent.type(screen.getByRole('combobox'), 'launcher')
    await userEvent.click(await within(palette()).findByRole('option', { name: 'Install terminal command' }))
    expect(onOpenSettings).toHaveBeenCalledWith('Tools and folders')
    expect(PlatformService.InstallTerminalCommand).not.toHaveBeenCalled()
  })

  it('offers Blame on a file result, from its button or the keyboard', async () => {
    vi.mocked(StatusService.ListFiles).mockResolvedValue(['src/parse.ts', 'README.md'])
    const onBlameFile = vi.fn()
    renderPalette(undefined, { onBlameFile })
    await userEvent.type(screen.getByRole('combobox'), 'parse')
    const file = await within(palette()).findByRole('option', { name: /File history of src\/parse.ts/ })
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    expect(onBlameFile).toHaveBeenCalledWith('src/parse.ts')
    expect(file).not.toBeInTheDocument()
  })

  it('offers Blame on a file result from its button', async () => {
    vi.mocked(StatusService.ListFiles).mockResolvedValue(['src/parse.ts'])
    const onBlameFile = vi.fn()
    renderPalette(undefined, { onBlameFile })
    await userEvent.type(screen.getByRole('combobox'), 'parse')
    const file = await within(palette()).findByRole('option', { name: /File history of src\/parse.ts/ })
    await userEvent.click(within(file).getByRole('button', { name: 'Blame src/parse.ts', hidden: true }))
    expect(onBlameFile).toHaveBeenCalledWith('src/parse.ts')
  })

  it('lists tags once typed for and opens the tagged commit', async () => {
    vi.mocked(TagService.ListTags).mockResolvedValue([
      { name: 'v1.1', sha: 'abc1234def', annotated: true, date: new Date().toISOString() },
    ] as never)
    vi.mocked(HistoryService.GetCommitPosition).mockResolvedValue(12)
    const onOpenCommit = vi.fn()
    renderPalette(undefined, { onOpenCommit })

    expect(within(palette()).queryByRole('option', { name: 'Tag v1.1' })).not.toBeInTheDocument()
    await userEvent.type(screen.getByRole('combobox'), 'v1')
    await userEvent.click(await within(palette()).findByRole('option', { name: 'Tag v1.1' }))
    await vi.waitFor(() => expect(onOpenCommit).toHaveBeenCalledWith('abc1234def', 12))
  })

  it('lists an action the text starts the name of above the commits, and counts every row', async () => {
    vi.mocked(HistoryService.SearchHistory).mockResolvedValue([
      { sha: 'c0ffee1234', subject: 'docs: release readiness notes', date: new Date().toISOString() },
    ] as never)
    renderPalette()

    await userEvent.type(screen.getByRole('combobox'), 'release r')
    const commit = await within(palette()).findByRole('option', { name: /docs: release readiness notes/ })
    const options = within(palette()).getAllByRole('option')
    expect(options.indexOf(paletteAction('Release readiness'))).toBeLessThan(options.indexOf(commit))
    expect(within(palette()).getByText(`${options.length} results`)).toBeInTheDocument()
  })

  it('says plainly when nothing matches, with nothing to select', async () => {
    renderPalette()

    await userEvent.type(screen.getByRole('combobox'), 'zzzz')
    expect(within(palette()).getByText('Nothing named “zzzz”.')).toBeInTheDocument()
    expect(within(palette()).queryAllByRole('option')).toHaveLength(0)
  })
})

describe('QuickSwitchPalette Workspace actions', () => {
  it('lists every sidebar action by its sidebar name', async () => {
    vi.mocked(SettingsService.GetSidebarSections).mockResolvedValue({ toolbox: true })
    renderPalette()
    await waitFor(() => expect(document.querySelector('.nav-pane-tool')).not.toBeNull())

    const sidebar = [...document.querySelectorAll('.nav-pane-tool:not([aria-expanded])')].map((b) =>
      b.getAttribute('title'),
    )
    const options = within(palette())
      .getAllByRole('option')
      .map((o) => o.getAttribute('aria-label'))
    expect(sidebar).toEqual([
      'Terminal panel',
      expect.stringMatching(/^(Reveal in|Open in File Manager)/),
      'Open in VS Code',
      'Undo last operation',
      'Recover discarded work',
      'Reflog',
      'Bisect',
      'Apply patch…',
      'Git hooks',
    ])
    for (const name of sidebar) expect(options).toContain(name)
    expect(options).toContain('Check integrity')
    expect(options).toContain('Run cleanup')
  })

  it('previews the undo and applies it once confirmed', async () => {
    const plan = {
      operation: 'rebase',
      detail: '',
      branch: 'feature',
      from: 'b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1',
      to: 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0',
      switchTo: '',
      mode: 'keep',
      removed: 1,
      restored: 1,
      pushed: false,
    } as UndoPlanInfo
    vi.mocked(UndoService.Preview).mockResolvedValue(plan)
    vi.mocked(UndoService.Apply).mockResolvedValue()
    const onBranchChanged = vi.fn()
    renderPalette(onBranchChanged)

    await userEvent.click(paletteAction('Undo last operation'))

    const dialog = await screen.findByRole('alertdialog', { name: 'Undo rebase' })
    expect(dialog).toHaveTextContent(
      'feature moves from b2c3d4e to a1b2c3d. 1 commit leaves the branch. 1 commit comes back.',
    )
    expect(screen.queryByRole('dialog', { name: 'Go to anything' })).not.toBeInTheDocument()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Undo rebase' }))

    await vi.waitFor(() => expect(UndoService.Apply).toHaveBeenCalledWith(REPO, plan))
    await vi.waitFor(() => expect(onBranchChanged).toHaveBeenCalled())
  })

  it('shows in the sidebar why there is nothing to undo', async () => {
    vi.mocked(UndoService.Preview).mockRejectedValue(new Error('Nothing to undo.'))
    renderPalette()

    await userEvent.click(paletteAction('Undo last operation'))

    expect((await screen.findByText('Could not undo: Nothing to undo.')).parentElement).toHaveClass(
      'nav-pane-feedback-error',
    )
  })

  it('opens the Reflog window', async () => {
    vi.mocked(ReflogService.GetReflog).mockResolvedValue([])
    renderPalette()

    await userEvent.click(paletteAction('Reflog'))

    const reflog = await screen.findByRole('dialog', { name: 'Reflog' })
    expect(await within(reflog).findByText('No reflog entries.')).toBeInTheDocument()
    expect(ReflogService.GetReflog).toHaveBeenCalledWith(REPO, expect.any(Number))
  })

  it('acts on a reflog entry from its row', async () => {
    vi.mocked(ReflogService.GetReflog).mockResolvedValue([
      {
        selector: 'HEAD@{0}',
        sha: 'abc1234def',
        action: 'commit: Add thing',
        date: '2026-10-01T00:00:00Z',
        subject: 'Add thing',
      },
    ])
    vi.mocked(BranchService.CheckoutCommit).mockResolvedValue()
    renderPalette()

    await userEvent.click(paletteAction('Reflog'))
    const reflog = await screen.findByRole('dialog', { name: 'Reflog' })
    expect(reflog).toHaveClass('diff-sheet')
    await userEvent.click(await within(reflog).findByRole('button', { name: 'More actions for abc1234' }))
    expect([...document.querySelectorAll('.context-menu button')].map((b) => b.textContent)).toEqual([
      'Check out',
      'Branch here',
      'Cherry-pick',
      'Revert',
      'Fixup into this commit',
      'Reset to here…',
      'Export patch…',
      'Add note…',
      'Copy SHA',
    ])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Check out' }))
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Check out' }))
    expect(BranchService.CheckoutCommit).toHaveBeenCalledWith(REPO, 'abc1234def')
  })

  it('opens the Bisect wizard', async () => {
    vi.mocked(BisectService.IsActive).mockResolvedValue(false)
    renderPalette()

    await userEvent.click(paletteAction('Bisect'))

    const bisect = await screen.findByRole('dialog', { name: 'Bisect' })
    expect(await within(bisect).findByRole('button', { name: 'Start bisect' })).toBeInTheDocument()
  })

  it('reports an imported patch in the sidebar', async () => {
    vi.mocked(PatchService.ImportPatch).mockResolvedValue('Patch applied to the working tree.')
    renderPalette()

    await userEvent.click(paletteAction('Apply patch…'))

    expect((await screen.findByText('Patch applied to the working tree.')).parentElement).toHaveClass(
      'nav-pane-feedback-notice',
    )
    expect(PatchService.ImportPatch).toHaveBeenCalledWith(REPO)
  })

  it('finds a note from Go to anything and opens it', async () => {
    const user = userEvent.setup()
    vi.mocked(BranchService.ListLocal).mockResolvedValue([])
    const note = {
      kind: 'branch',
      target: 'release',
      subject: '',
      text: 'Wait for the audit',
      updatedAt: '2026-01-01T00:00:00Z',
      stale: false,
      id: '',
      path: '',
      line: 0,
      oldLine: 0,
    }
    const onOpenNote = vi.fn()
    const notes = { notes: [note], noteFor: () => undefined, edit: vi.fn(), openList: vi.fn() }
    render(
      <NotesContext.Provider value={notes}>
        <QuickSwitchPalette
          repoPath={REPO}
          repo={repo}
          workspaceActions={[]}
          onClose={vi.fn()}
          onOpenSettings={vi.fn()}
          onPull={vi.fn()}
          onPullMerge={vi.fn()}
          onPullRebase={vi.fn()}
          onPush={vi.fn()}
          onFetchAll={vi.fn()}
          onOpenFile={vi.fn()}
          onSearchFiles={vi.fn()}
          onOpenCommit={vi.fn()}
          onOpenNote={onOpenNote}
        />
      </NotesContext.Provider>,
    )

    await user.type(screen.getByRole('combobox'), 'audit')
    await user.click(await screen.findByRole('option', { name: /Note on release/ }))

    expect(onOpenNote).toHaveBeenCalledWith(note)
  })
})

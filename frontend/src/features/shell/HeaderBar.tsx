import clsx from 'clsx'
import { HistoryService, UndoService, type NoteInfo } from '@current-client-bindings/app'
import { System } from '@wailsio/runtime'
import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  Inbox,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Undo2,
  type LucideIcon,
  X,
} from 'lucide-react'
import { useEventCallback, useOnClickOutside } from 'usehooks-ts'
import BranchPill from '../../components/git/BranchPill'
import ContextMenu, { type ContextMenuItem, type ContextMenuState } from '../../components/controls/ContextMenu'
import FileHistoryPanel from '../history/FileHistoryPanel'
import IdentityBadge from '../../components/git/IdentityBadge'
import Kbd from '../../components/controls/Kbd'
import type { ActionResult } from '../../lib/actionResult'
import { useBranchStatus } from '../../lib/useBranchStatus'
import BlameView from '../history/BlameView'
import { undoActionLabel } from '../history/undoPreview'
import { isTypingTarget, matchesShortcut, shortcutLabel, withShortcut } from '../../lib/shortcuts'
import { useCurrentUser } from '../../lib/useCurrentUser'
import { useFetchAll } from '../remotes/useFetchAll'
import { useLaneColors } from '../../lib/laneColor'
import { operationBadge, operationNoun } from '../../lib/conflictWords'
import { baseName } from '../../lib/paths'
import { relativeTime } from '../../lib/relativeTime'
import { useClockTick } from '../../lib/useClockTick'
import type { useRepositoryLifecycle } from '../repositories/useRepositoryLifecycle'
import BreadcrumbPanel, { type PanelView } from './BreadcrumbPanel'
import QuickSwitchPalette, { type ElsewhereTarget } from './QuickSwitchPalette'
import { ignoreDecorativeFailure } from '../../lib/errors'
import type { PaletteAction } from './paletteActions'
import type { WorkspaceAction } from './useWorkspaceActions'
import RepoPickerModal from '../repositories/RepoPickerModal'
import RepoTabChip from '../repositories/RepoTabChip'
import SearchModal from '../search/SearchModal'
import './HeaderBar.scss'
import { useWindowKeydown } from '../../lib/useWindowKeydown'
import GitOutput from '../../components/chrome/GitOutput'
import { capitalize } from '../../lib/text'

interface HeaderBarProps {
  repoPath: string
  repoVersion: number
  lastFetchedAt: Date | null
  pruneOnFetch: boolean
  onResult?: (result: ActionResult) => void
  repo: ReturnType<typeof useRepositoryLifecycle>
  dirty: boolean
  // Whether the Inbox, a view across every open repository beside the tabs, is open.
  inboxOpen?: boolean
  onToggleInbox?: () => void
  onUndo?: () => void
  onOpenChange?: (number: number) => void
  onShowStashes?: () => void
  // Host rows the Inbox hasn't shown yet, after a refresh.
  inboxUnseen?: number
  workspaceActions: WorkspaceAction[]
  // The palette's own entries for views, creating, releasing and tools.
  paletteActions?: PaletteAction[]
  settingsGroups?: string[]
  onOpenSettings: (group?: string) => void
  onPull: () => void
  onPullMerge: () => void
  onPullRebase: () => void
  onPush: () => void
  onForcePush: () => void
  onPushTags: () => void
  onPushSetUpstream: () => void
  onBranchChanged?: () => void
  onFetched?: () => void
  onOpenCommit: (sha: string, position: number) => void
  onOpenNote?: (note: NoteInfo) => void
  onCloseTab?: (path: string) => void
  // Repositories with a shell open in the terminal panel, marked on their tabs.
  terminalsRunning?: string[]
  syncing: boolean
  // "merge", "rebase", "cherry-pick", "revert" or "am" while one is in progress.
  operation?: string | null
  // Settings' default repository location, shown in the Open repository dialog.
  defaultRepoLocation?: string
  // Supplied by an app embedding Current Client, such as a switch between its views.
  accessory?: ReactNode
}

// What a chip needs: the name in mono, its margins, and room for dirty or ahead marks.
const chipWidth = (path: string, summary?: { ahead?: number; behind?: number }) =>
  baseName(path).length * 7.3 + 30 + (summary?.ahead || summary?.behind ? 24 : 0)
const RESERVED_TAB_WIDTH = 72
const UNDO_LABEL = 'Undo last operation'

function HeaderBar({
  repoPath,
  repoVersion,
  lastFetchedAt,
  pruneOnFetch,
  onResult,
  repo,
  dirty,
  inboxOpen = false,
  onToggleInbox,
  onUndo,
  onOpenChange,
  onShowStashes,
  inboxUnseen = 0,
  workspaceActions,
  paletteActions,
  settingsGroups,
  onOpenSettings,
  onPull,
  onPullMerge,
  onPullRebase,
  onPush,
  onForcePush,
  onPushTags,
  onPushSetUpstream,
  onBranchChanged,
  onFetched,
  onOpenCommit,
  onOpenNote,
  onCloseTab,
  terminalsRunning,
  syncing,
  operation = null,
  defaultRepoLocation = '',
  accessory,
}: HeaderBarProps) {
  useClockTick()
  const { branchColor } = useLaneColors()
  const currentUser = useCurrentUser(repoPath)
  const branchStatus = useBranchStatus(repoPath, repoVersion)
  const fetchAllOp = useFetchAll(
    repoPath,
    () => {
      onFetched?.()
      onResult?.({ text: 'Fetched' })
    },
    pruneOnFetch,
  )
  const [branchSwitcherOpen, setBranchSwitcherOpen] = useState(false)
  const [panelView, setPanelView] = useState<PanelView>('branch')
  const [quickSwitchOpen, setQuickSwitchOpen] = useState(false)
  const [blamePath, setBlamePath] = useState<string | null>(null)
  const [undoLabel, setUndoLabel] = useState(UNDO_LABEL)
  const previewUndo = () => {
    UndoService.Preview(repoPath)
      .then((plan) => setUndoLabel(undoActionLabel(plan)))
      .catch(() => setUndoLabel(UNDO_LABEL))
  }
  const [fileHistoryPath, setFileHistoryPath] = useState<string | null>(null)
  // A result from another repository opens once that repository is the open one.
  const [goingTo, setGoingTo] = useState<{ path: string; target: ElsewhereTarget } | null>(null)
  const goElsewhere = (path: string, target: ElsewhereTarget) => {
    setGoingTo({ path, target })
    void repo.openRecent(path).then((opened) => {
      if (!opened) setGoingTo(null)
    })
  }
  const openTarget = useEventCallback((path: string, target: ElsewhereTarget) => {
    if (target.kind === 'file') setFileHistoryPath(target.path)
    if (target.kind === 'note') onOpenNote?.(target.note)
    if (target.kind === 'commit') {
      HistoryService.GetCommitPosition(path, target.sha)
        .then((position) => onOpenCommit(target.sha, position))
        .catch(ignoreDecorativeFailure)
    }
  })
  useEffect(() => {
    if (!goingTo || goingTo.path !== repoPath) return
    setGoingTo(null)
    openTarget(goingTo.path, goingTo.target)
  }, [goingTo, repoPath, openTarget])
  const [searchOpen, setSearchOpen] = useState(false)
  const [dragPath, setDragPath] = useState<string | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [syncMenu, setSyncMenu] = useState<ContextMenuState | null>(null)
  const [panelPosition, setPanelPosition] = useState<{ top: number; left: number } | null>(null)
  const branchSwitcherRef = useRef<HTMLDetailsElement>(null)

  useOnClickOutside(branchSwitcherRef, () => setBranchSwitcherOpen(false))

  // position: fixed escapes the scrolling tab strip's overflow clipping.
  useEffect(() => {
    if (!branchSwitcherOpen) {
      setPanelPosition(null)
      return
    }
    const rect = branchSwitcherRef.current?.getBoundingClientRect()
    if (rect) setPanelPosition({ top: rect.bottom + 4, left: rect.left })
  }, [branchSwitcherOpen])

  // preventDefault stops <summary> from closing an open panel when switching halves.
  const openPanel = (view: PanelView) => (e: React.MouseEvent) => {
    e.preventDefault()
    setPanelView(view)
    setBranchSwitcherOpen(true)
  }

  const onDropTab = (targetPath: string) => {
    if (!dragPath || dragPath === targetPath) {
      setDragPath(null)
      return
    }
    const withoutDragged = repo.tabs.filter((p) => p !== dragPath)
    const targetIndex = withoutDragged.indexOf(targetPath)
    const next = [...withoutDragged.slice(0, targetIndex), dragPath, ...withoutDragged.slice(targetIndex)]
    repo.reorderTabs(next)
    setDragPath(null)
  }

  const fetchedLabel = fetchAllOp.running
    ? 'Fetching…'
    : lastFetchedAt
      ? `Fetched ${relativeTime(lastFetchedAt)}`
      : 'Not fetched yet'

  // `due` colors it while there is something to pull or push.
  const syncButton = (
    id: 'fetch' | 'pull' | 'push',
    label: string,
    Icon: LucideIcon,
    title: string,
    onClick: (e: React.MouseEvent) => void,
    items: ContextMenuItem[],
    disabled = false,
    due = false,
  ) => {
    const name = capitalize(id)
    const blocked = operation ? `Finish the ${operationNoun(operation)} first` : null
    const className = due ? 'header-bar-sync header-bar-sync-due' : 'header-bar-sync'
    return (
      <span className={`header-bar-sync-group header-bar-sync-${id}`}>
        <button
          type="button"
          className={className}
          onClick={disabled || blocked ? undefined : onClick}
          disabled={!!blocked}
          title={blocked ?? title}
        >
          <Icon size={14} strokeWidth={1.5} />
          <span className="header-bar-sync-label">{label}</span>
        </button>
        <button
          type="button"
          className={`${className} header-bar-sync-more`}
          aria-label={`${name} options`}
          title={blocked ?? `${name} options`}
          disabled={disabled || !!blocked}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect()
            setSyncMenu({ x: rect.right, y: rect.bottom + 4, items, align: 'end' })
          }}
        >
          <ChevronDown size={12} strokeWidth={1.5} />
        </button>
      </span>
    )
  }

  // Names stay readable: what doesn't fit moves to a menu rather than shrinking.
  const tabStrip = useRef<HTMLDivElement>(null)
  const [tabRoom, setTabRoom] = useState(Infinity)
  useLayoutEffect(() => {
    const strip = tabStrip.current
    if (!strip || typeof ResizeObserver === 'undefined') return
    const measure = () => {
      const active = strip.querySelector<HTMLElement>('.header-bar-switcher')?.offsetWidth ?? 0
      if (strip.clientWidth > 0) setTabRoom(strip.clientWidth - active - RESERVED_TAB_WIDTH)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(strip)
    const active = strip.querySelector('.header-bar-switcher')
    if (active) observer.observe(active)
    return () => observer.disconnect()
  }, [repoPath])
  const inactiveTabs = repo.tabs.filter((path) => path !== repoPath)
  let usedRoom = 0
  const fitting = inactiveTabs.filter((path) => {
    usedRoom += chipWidth(path, repo.tabSummaries[path])
    return usedRoom <= tabRoom
  })
  const overflowTabs = inactiveTabs.filter((path) => !fitting.includes(path))
  const shownTabs = repo.tabs.filter((path) => !overflowTabs.includes(path))

  useWindowKeydown((e) => {
    // Ctrl+P is the cursor-up key in a Mac text field, so only Command takes it there.
    const quickOpen = matchesShortcut(e, 'mod+P') && (!System.IsMac() || e.metaKey)
    if (matchesShortcut(e, 'mod+K') || matchesShortcut(e, 'mod+shift+P') || quickOpen) {
      e.preventDefault()
      setQuickSwitchOpen((open) => !open)
    }
    if (matchesShortcut(e, 'mod+shift+F')) {
      e.preventDefault()
      setSearchOpen(true)
    }
    if (onUndo && matchesShortcut(e, 'mod+shift+Z') && !isTypingTarget(e.target)) {
      e.preventDefault()
      onUndo()
    }
    if (operation || syncing) return
    const sync = [
      ['mod+shift+T', () => void fetchAllOp.fetchPrimary()],
      ['mod+shift+L', onPull],
      ['mod+shift+K', onPush],
    ] as const
    for (const [keys, run] of sync) {
      if (matchesShortcut(e, keys)) {
        e.preventDefault()
        run()
      }
    }
  })

  return (
    <header className="header-bar" data-pane="header">
      <div ref={tabStrip} className="header-bar-tabs" aria-label="Open repositories">
        {shownTabs.map((path) =>
          path === repoPath ? (
            <details
              key={path}
              ref={branchSwitcherRef}
              className="header-bar-switcher"
              open={branchSwitcherOpen}
              onToggle={(e) => setBranchSwitcherOpen(e.currentTarget.open)}
              draggable
              onDragStart={() => setDragPath(path)}
              onDragOver={(e: DragEvent) => e.preventDefault()}
              onDrop={() => onDropTab(path)}
            >
              <summary className="header-bar-repo">
                <span className="header-bar-repo-name" onClick={openPanel('repo')}>
                  {baseName(repoPath)}
                </span>
                {branchStatus && (
                  <>
                    <span className="header-bar-repo-sep">|</span>
                    <span className="header-bar-branch-target" onClick={openPanel('branch')}>
                      <BranchPill
                        name={branchStatus.detachedAt ? `HEAD ${branchStatus.detachedAt}` : branchStatus.current}
                        color={branchColor(branchStatus.current, true)}
                        current
                        bare
                        dirty={dirty}
                      />
                    </span>
                  </>
                )}
                {operation && <span className="header-bar-mode">{operationBadge(operation)}</span>}
                <ChevronDown size={12} strokeWidth={1.5} className="header-bar-repo-chevron" />
                {repo.tabs.length > 1 && (
                  <button
                    type="button"
                    className="header-bar-repo-close"
                    aria-label={`Close ${baseName(repoPath)}`}
                    onClick={(e) => {
                      e.preventDefault()
                      e.stopPropagation()
                      repo.closeTab(path)
                    }}
                  >
                    <X size={11} strokeWidth={1.75} />
                  </button>
                )}
              </summary>
              {branchSwitcherOpen && panelPosition && (
                <div
                  className="header-bar-breadcrumb-anchor"
                  style={{ top: panelPosition.top, left: panelPosition.left }}
                >
                  <BreadcrumbPanel
                    repoPath={repoPath}
                    repo={repo}
                    view={panelView}
                    onViewChange={setPanelView}
                    onBranchChanged={onBranchChanged}
                    onFetched={onFetched}
                    pruneOnFetch={pruneOnFetch}
                    onOpenAnother={() => {
                      setBranchSwitcherOpen(false)
                      setPickerOpen(true)
                    }}
                  />
                </div>
              )}
            </details>
          ) : (
            <RepoTabChip
              key={path}
              path={path}
              summary={repo.tabSummaries[path]}
              onFocus={() => repo.openRecent(path)}
              onClose={() => (onCloseTab ?? repo.closeTab)(path)}
              terminalRunning={terminalsRunning?.includes(path)}
              onDragStart={() => setDragPath(path)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={() => onDropTab(path)}
            />
          ),
        )}
        {overflowTabs.length > 0 && (
          <button
            type="button"
            className="header-bar-tabs-more"
            aria-label={`${overflowTabs.length} more open repositories`}
            title={overflowTabs.map(baseName).join('\n')}
            onClick={(e) => {
              const box = e.currentTarget.getBoundingClientRect()
              setSyncMenu({
                x: box.left,
                y: box.bottom + 4,
                items: overflowTabs.map((path) => ({ label: baseName(path), onClick: () => repo.openRecent(path) })),
              })
            }}
          >
            +{overflowTabs.length}
          </button>
        )}
        <button
          type="button"
          className="header-bar-icon-button"
          aria-label="Open another repository"
          title="Open another repository"
          onClick={() => setPickerOpen(true)}
        >
          <Plus size={16} strokeWidth={1.75} />
        </button>
      </div>

      <div className="header-bar-sync-cluster">
        {syncButton(
          'fetch',
          fetchAllOp.running ? 'Cancel' : 'Fetch',
          RefreshCw,
          fetchAllOp.running
            ? 'Cancel fetch'
            : withShortcut(`${fetchedLabel}. Fetch${pruneOnFetch ? ' and prune' : ''}`, 'mod+shift+T'),
          fetchAllOp.running ? fetchAllOp.cancel : () => fetchAllOp.fetchPrimary(),
          [
            { label: 'Fetch and prune', onClick: fetchAllOp.fetchPrune },
            { label: 'Fetch all remotes', onClick: fetchAllOp.fetchAll },
          ],
          syncing,
        )}
        {syncButton(
          'pull',
          branchStatus && branchStatus.behind > 0 ? `Pull ${branchStatus.behind}` : 'Pull',
          ArrowDown,
          `${withShortcut('Pull', 'mod+shift+L')}, shift-click to rebase`,
          (e?: React.MouseEvent) => (e?.shiftKey ? onPullRebase() : onPull()),
          [
            { label: 'Pull (merge)', onClick: onPullMerge },
            { label: 'Pull (rebase)', onClick: onPullRebase },
          ],
          syncing,
          !!branchStatus && branchStatus.behind > 0,
        )}
        {syncButton(
          'push',
          branchStatus && branchStatus.ahead > 0 ? `Push ${branchStatus.ahead}` : 'Push',
          ArrowUp,
          `${withShortcut('Push', 'mod+shift+K')}, shift-click to force-push`,
          (e?: React.MouseEvent) => (e?.shiftKey ? onForcePush() : onPush()),
          [
            { label: 'Push tags', onClick: onPushTags },
            { label: 'Set upstream…', onClick: onPushSetUpstream },
            { label: 'Force-push (with lease)…', onClick: onForcePush, destructive: true },
          ],
          syncing,
          !!branchStatus && branchStatus.ahead > 0,
        )}
        {fetchAllOp.error && (
          <div className="header-bar-fetch-error" role="alert">
            <GitOutput message={fetchAllOp.error} summary="Fetch failed" popover />
          </div>
        )}
      </div>
      {syncMenu && <ContextMenu state={syncMenu} onClose={() => setSyncMenu(null)} />}
      {onUndo && (
        <button
          type="button"
          className="header-bar-icon-button"
          aria-label={undoLabel}
          title={withShortcut(undoLabel, 'mod+shift+Z')}
          onPointerEnter={previewUndo}
          onFocus={previewUndo}
          onClick={onUndo}
        >
          <Undo2 size={16} strokeWidth={1.75} />
        </button>
      )}
      <span className="header-bar-divider" />

      <button
        type="button"
        className="header-bar-quick-switch"
        aria-label="Go to anything"
        onClick={() => setQuickSwitchOpen(true)}
      >
        <Search size={14} strokeWidth={1.75} aria-hidden="true" />
        <span className="header-bar-quick-switch-label">Go to anything</span> <Kbd>{shortcutLabel('mod+K')}</Kbd>
      </button>

      {accessory}

      {onToggleInbox && (
        <button
          type="button"
          className={clsx('header-bar-inbox', inboxOpen && 'header-bar-inbox-open')}
          aria-pressed={inboxOpen}
          aria-label={inboxUnseen > 0 ? `Inbox, ${inboxUnseen} new` : 'Inbox'}
          title={
            inboxUnseen > 0
              ? `${inboxUnseen} new since the last refresh, across the open repositories`
              : 'What is waiting across the open repositories'
          }
          onClick={onToggleInbox}
        >
          <Inbox size={14} strokeWidth={1.75} />
          <span className="header-bar-inbox-label">Inbox</span>
          {inboxUnseen > 0 && <span className="header-bar-inbox-count">{inboxUnseen}</span>}
        </button>
      )}

      <button
        type="button"
        className="header-bar-icon-button"
        onClick={() => onOpenSettings()}
        aria-label="Settings"
        title="Settings"
      >
        <Settings size={18} strokeWidth={1.75} />
      </button>

      {currentUser && <IdentityBadge identity={currentUser} name={currentUser.name} email={currentUser.email} />}

      {blamePath && <BlameView repoPath={repoPath} path={blamePath} onClose={() => setBlamePath(null)} />}
      {quickSwitchOpen && (
        <QuickSwitchPalette
          repoPath={repoPath}
          repo={repo}
          onClose={() => setQuickSwitchOpen(false)}
          onBranchChanged={onBranchChanged}
          workspaceActions={workspaceActions}
          actions={paletteActions}
          settingsGroups={settingsGroups}
          onOpenSettings={onOpenSettings}
          onPull={onPull}
          onPullMerge={onPullMerge}
          onPullRebase={onPullRebase}
          onPush={onPush}
          onFetchAll={fetchAllOp.fetchAll}
          onOpenFile={setFileHistoryPath}
          onBlameFile={setBlamePath}
          onOpenChange={onOpenChange}
          onShowStashes={onShowStashes}
          onSearchFiles={() => setSearchOpen(true)}
          onOpenCommit={onOpenCommit}
          onOpenNote={onOpenNote}
          onGoElsewhere={goElsewhere}
        />
      )}
      {fileHistoryPath && (
        <FileHistoryPanel repoPath={repoPath} path={fileHistoryPath} onClose={() => setFileHistoryPath(null)} />
      )}
      {searchOpen && (
        <SearchModal
          repoPath={repoPath}
          others={repo.tabs.filter((path) => path !== repoPath)}
          onClose={() => setSearchOpen(false)}
          onOpenFileHistory={(path) => {
            setSearchOpen(false)
            setFileHistoryPath(path)
          }}
        />
      )}
      {pickerOpen && (
        <RepoPickerModal
          repo={repo}
          defaultLocation={defaultRepoLocation}
          onOpenSettings={() => {
            setPickerOpen(false)
            onOpenSettings()
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}
    </header>
  )
}

export default HeaderBar

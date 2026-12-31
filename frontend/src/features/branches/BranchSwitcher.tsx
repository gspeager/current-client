import { useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Cloud, GitBranchPlus, RefreshCw, Search } from 'lucide-react'
import { BranchService, RemoteService, StatusService } from '@current-client-bindings/app'
import { localNameFor } from './branches'
import CheckingOut from './CheckingOut'
import { useCheckingOut } from './useCheckingOut'
import WorkingIcon from '../../components/controls/WorkingIcon'
import { toBranchName } from '../../lib/branchName'
import { useLaneColors } from '../../lib/laneColor'
import { plural } from '../../lib/plural'
import { relativeTime } from '../../lib/relativeTime'
import { useClockTick } from '../../lib/useClockTick'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import { useDeleteRemoteBranch } from '../remotes/useDeleteRemoteBranch'
import { useFetchAll } from '../remotes/useFetchAll'
import BranchPill from '../../components/git/BranchPill'
import ContextMenu, { isMenuKey, menuAnchor, type ContextMenuState } from '../../components/controls/ContextMenu'
import { useAction } from '../../lib/useAction'
import { arrowIntoList } from '../../lib/useRovingRows'
import GitOutput from '../../components/chrome/GitOutput'
import './BranchSwitcher.scss'

interface BranchSwitcherProps {
  repoPath: string
  onBranchChanged?: () => void
  onFetched?: () => void
  pruneOnFetch?: boolean
}

function loadSwitcher(repoPath: string) {
  return Promise.all([
    BranchService.ListLocal(repoPath),
    BranchService.ListRemote(repoPath),
    BranchService.CurrentBranchStatus(repoPath)
      .then((status) => status.ahead)
      .catch(() => 0),
    StatusService.GetStatus(repoPath)
      .then((files) => files.length)
      .catch(() => 0),
    RemoteService.List(repoPath)
      .then((remotes) => remotes.map((r) => r.name))
      .catch(() => []),
  ]).then(([local, remote, ahead, dirtyCount, remoteNames]) => ({ local, remote, ahead, dirtyCount, remoteNames }))
}

function BranchSwitcher({ repoPath, onBranchChanged, onFetched, pruneOnFetch = false }: BranchSwitcherProps) {
  useClockTick()
  const { branchColor } = useLaneColors()
  const [filter, setFilter] = useState('')
  const { data, error: loadError, reload: load } = useAsyncData(() => loadSwitcher(repoPath), [repoPath])
  const { prompt } = useDialogs()
  const { error: actionError, setError: setActionError, fail } = useAction()
  const error = loadError ?? actionError
  const localBranches = data?.local ?? []
  const remoteBranches = data?.remote ?? []
  const ahead = data?.ahead ?? 0
  const dirtyCount = data?.dirtyCount ?? 0
  const localName = (remoteBranch: string) => localNameFor(remoteBranch, data?.remoteNames ?? [])
  const branchChanged = () => {
    load()
    onBranchChanged?.()
  }

  const { checkingOut, track } = useCheckingOut()
  const checkoutBranch = (name: string, row = name) => {
    setActionError(null)
    track(row, () => BranchService.CheckoutBranch(repoPath, name).then(branchChanged).catch(fail))
  }

  const newBranchFromHead = async () => {
    const name = await prompt({
      title: 'New branch',
      label: 'Branch name (from HEAD)',
      confirmLabel: 'Create',
      transform: toBranchName,
    })
    if (!name) return
    setActionError(null)
    BranchService.CreateBranch(repoPath, name)
      .then(() => BranchService.CheckoutBranch(repoPath, name))
      .then(branchChanged)
      .catch(fail)
  }

  const fetchAllOp = useFetchAll(
    repoPath,
    () => {
      onFetched?.()
      load()
    },
    pruneOnFetch,
  )

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const deleteRemote = useDeleteRemoteBranch(repoPath, branchChanged)

  const remoteMenu = (name: string) => (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault()
    setContextMenu({
      ...menuAnchor(e),
      title: name,
      items: [
        { label: 'Check out', onClick: () => checkoutBranch(localName(name), name) },
        {
          label: 'Delete on remote…',
          onClick: () => void deleteRemote.deleteRemoteBranch(name),
          destructive: true,
          disabled: deleteRemote.running,
        },
      ],
    })
  }

  const current = localBranches.find((b) => b.current) ?? null
  const query = filter.trim().toLowerCase()
  const filteredLocal = localBranches.filter((b) => !b.current && b.name.toLowerCase().includes(query))
  const localNames = new Set(localBranches.map((b) => b.name))
  const filteredRemote = remoteBranches.filter((name) => name.toLowerCase().includes(query))

  return (
    <div className="branch-switcher">
      <div className="branch-switcher-filter">
        <Search size={14} strokeWidth={1.5} />
        <input
          aria-label="Filter branches"
          placeholder="Filter branches…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => arrowIntoList(e, 'button.branch-switcher-row')}
          autoFocus
        />
      </div>

      {error && <p className="branch-switcher-error">{error}</p>}
      {fetchAllOp.error && (
        <div className="branch-switcher-error">
          Could not fetch: {fetchAllOp.error}
          <GitOutput message={fetchAllOp.error} />
        </div>
      )}
      {deleteRemote.error && <p className="branch-switcher-error">Could not delete on remote: {deleteRemote.error}</p>}

      {current && (
        <div className="branch-switcher-section">
          <span className="branch-switcher-label">Checked out</span>
          <div className="branch-switcher-row branch-switcher-row-current">
            <BranchPill
              name={current.name}
              color={branchColor(current.name, true)}
              current
              bare
              dirty={dirtyCount > 0}
            />
            <span className="branch-switcher-meta">
              {ahead > 0 && <span className="branch-switcher-ahead">↑{ahead}</span>}
              {dirtyCount > 0 && <span className="branch-switcher-dirty">{plural(dirtyCount, 'changed file')}</span>}
            </span>
          </div>
        </div>
      )}

      <div className="branch-switcher-section">
        <div className="branch-switcher-section-header">
          <span className="branch-switcher-label">Local branches</span>
          <span className="branch-switcher-count">{filteredLocal.length}</span>
        </div>
        {filteredLocal.map((b) => (
          <button type="button" key={b.name} className="branch-switcher-row" onClick={() => checkoutBranch(b.name)}>
            <BranchPill name={b.name} color={branchColor(b.name, false)} bare />
            <span className="branch-switcher-meta">
              {checkingOut === b.name ? (
                <CheckingOut />
              ) : (
                <>
                  {b.ahead > 0 && <span className="branch-switcher-ahead">↑{b.ahead}</span>}
                  {b.behind > 0 && <span className="branch-switcher-behind">↓{b.behind}</span>}
                  {b.lastCommitDate && (
                    <span className="branch-switcher-time">{relativeTime(new Date(b.lastCommitDate))}</span>
                  )}
                </>
              )}
            </span>
          </button>
        ))}
      </div>

      <div className="branch-switcher-section">
        <div className="branch-switcher-section-header">
          <span className="branch-switcher-label">Remote</span>
          <span className="branch-switcher-count">{filteredRemote.length}</span>
        </div>
        {filteredRemote.map((name) => {
          const notLocal = !localNames.has(localName(name))
          return (
            <button
              type="button"
              key={name}
              className="branch-switcher-row branch-switcher-row-remote"
              onClick={() => checkoutBranch(localName(name), name)}
              onKeyDown={(e) => isMenuKey(e) && remoteMenu(name)(e)}
              onContextMenu={remoteMenu(name)}
            >
              <Cloud size={14} strokeWidth={1.5} className="branch-switcher-remote-icon" />
              <span className="branch-switcher-remote-name">{name}</span>
              {checkingOut === name ? (
                <span className="branch-switcher-meta">
                  <CheckingOut />
                </span>
              ) : (
                notLocal && <span className="branch-switcher-meta">not local</span>
              )}
            </button>
          )
        })}
      </div>

      <div className="branch-switcher-footer">
        <button type="button" onClick={newBranchFromHead}>
          <GitBranchPlus size={14} strokeWidth={1.75} />
          New branch from HEAD
        </button>
        <button type="button" onClick={fetchAllOp.running ? fetchAllOp.cancel : fetchAllOp.fetchAll}>
          <WorkingIcon icon={RefreshCw} working={fetchAllOp.running} />
          {fetchAllOp.running ? 'Fetching… (cancel)' : 'Fetch all'}
        </button>
      </div>
      {contextMenu && <ContextMenu state={contextMenu} onClose={() => setContextMenu(null)} />}
    </div>
  )
}

export default BranchSwitcher

import { useState } from 'react'
import { useSidebarCommand } from '../../lib/sidebarCommands'
import { Cloud, Pencil, Plus, RefreshCw, X } from 'lucide-react'
import { RowActionButtons, useRowMenu, type RowAction } from '../../components/controls/RowActions'
import { RemoteService, type RemoteInfo } from '@current-client-bindings/app'
import { useCancellableOperation } from '../../lib/cancellableOperation'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import PathText from '../../components/git/PathText'
import SidebarSection from '../../components/chrome/SidebarSection'
import type { SidebarSections } from '../../lib/useSidebarSections'
import { useAction } from '../../lib/useAction'
import GitOutput from '../../components/chrome/GitOutput'
import './RemotesPanel.scss'

interface RemotesPanelProps {
  repoPath: string
  sections: SidebarSections
  onFetched?: () => void
  pruneOnFetch?: boolean
}

// The host for a URL; null for a filesystem remote, whose path is shown instead.
function hostLabel(url: string): string | null {
  const httpMatch = url.match(/^\w+:\/\/(?:[^/]*@)?([^/]+)/)
  if (httpMatch) return httpMatch[1].replace(/^www\./, '')
  const sshMatch = url.match(/^[\w.-]+@([^:/]+)/)
  if (sshMatch) return sshMatch[1]
  return null
}

function RemotesPanel({ repoPath, sections, onFetched, pruneOnFetch = false }: RemotesPanelProps) {
  const {
    data: remotes,
    error: loadError,
    reload: loadRemotes,
  } = useAsyncData(() => RemoteService.List(repoPath), [repoPath])
  const { data: unchecked, reload: loadUnchecked } = useAsyncData(
    () => RemoteService.UncheckedCertificates(repoPath),
    [repoPath],
  )
  const { confirm, prompt } = useDialogs()
  const { error: actionError, setError: setActionError, fail } = useAction()
  const error = loadError ?? actionError
  const [newName, setNewName] = useState('')
  const [newUrl, setNewUrl] = useState('')
  const [showAddRemote, setShowAddRemote] = useState(false)
  useSidebarCommand('new-remote', () => setShowAddRemote(true))
  const [fetchingRemote, setFetchingRemote] = useState<string | null>(null)
  const fetchOp = useCancellableOperation()
  const rowMenu = useRowMenu()

  const change = (action: Promise<void>) => {
    setActionError(null)
    return action
      .then(() => {
        loadRemotes()
        loadUnchecked()
      })
      .catch(fail)
  }

  const addRemote = () =>
    void change(
      RemoteService.AddRemote(repoPath, newName, newUrl).then(() => {
        setNewName('')
        setNewUrl('')
        setShowAddRemote(false)
      }),
    )

  const removeRemote = async (name: string) => {
    const confirmed = await confirm({
      title: 'Remove remote',
      message: `Remove remote "${name}"?`,
      confirmLabel: 'Remove',
      destructive: true,
    })
    if (confirmed) void change(RemoteService.RemoveRemote(repoPath, name))
  }

  const editRemote = async (remote: RemoteInfo) => {
    const url = await prompt({
      title: 'Edit remote',
      label: `New URL for "${remote.name}"`,
      initialValue: remote.fetchUrl,
      confirmLabel: 'Save',
    })
    if (url) void change(RemoteService.EditRemote(repoPath, remote.name, url))
  }

  // remote is '*' while fetching all of them.
  const fetchWith = (remote: string, start: Parameters<typeof fetchOp.run>[0]) => {
    setFetchingRemote(remote)
    void fetchOp.run(start, onFetched).finally(() => setFetchingRemote(null))
  }

  const fetchRemote = (name: string) => fetchWith(name, (auth) => RemoteService.Fetch(repoPath, name, auth))

  const fetchAll = () => {
    const fetch = pruneOnFetch ? RemoteService.FetchAllPrune : RemoteService.FetchAll
    fetchWith('*', (auth) => fetch(repoPath, auth))
  }

  const hasRemotes = (remotes?.length ?? 0) > 0

  const remoteActions = (r: RemoteInfo): RowAction[] => [
    fetchingRemote === r.name
      ? { label: 'Cancel fetching', ariaLabel: `Cancel fetching ${r.name}`, icon: X, run: fetchOp.cancel }
      : {
          label: 'Fetch',
          ariaLabel: `Fetch ${r.name}`,
          icon: RefreshCw,
          run: () => fetchRemote(r.name),
          disabled: fetchingRemote !== null,
        },
    { label: 'Edit…', ariaLabel: `Edit ${r.name}`, icon: Pencil, run: () => void editRemote(r) },
    {
      label: 'Remove…',
      ariaLabel: `Remove ${r.name}`,
      icon: X,
      run: () => void removeRemote(r.name),
      destructive: true,
    },
  ]

  return (
    <div className="remotes-panel">
      <SidebarSection
        label="Remotes"
        count={remotes?.length}
        open={sections.isOpen('remotes', hasRemotes)}
        onToggle={() => sections.toggle('remotes', hasRemotes)}
        actions={
          <button
            type="button"
            className="remotes-panel-add"
            onClick={() => setShowAddRemote((v) => !v)}
            aria-label="Add remote"
            title="Add remote"
          >
            <Plus size={18} strokeWidth={1.75} />
          </button>
        }
        onPinnedEscape={() => setShowAddRemote(false)}
        pinned={
          showAddRemote && (
            <div className="remotes-panel-new">
              <input
                aria-label="new remote name"
                placeholder="Remote name"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                autoFocus
              />
              <input
                aria-label="new remote url"
                placeholder="Remote URL"
                value={newUrl}
                onChange={(e) => setNewUrl(e.target.value)}
              />
              <button type="button" onClick={addRemote} disabled={newName.trim() === '' || newUrl.trim() === ''}>
                Add remote
              </button>
            </div>
          )
        }
      >
        {error && <p className="remotes-panel-error">{error}</p>}
        {fetchOp.error && (
          <div className="remotes-panel-error">
            Could not fetch: {fetchOp.error}
            <GitOutput message={fetchOp.error} />
          </div>
        )}
        {remotes === null ? (
          <p className="remotes-panel-hint">Loading remotes…</p>
        ) : remotes.length === 0 ? (
          <p className="remotes-panel-hint">No remotes.</p>
        ) : (
          <>
            {remotes.length > 1 && (
              <button
                type="button"
                className="remotes-panel-fetch-all"
                onClick={fetchingRemote === '*' ? fetchOp.cancel : fetchAll}
                disabled={fetchingRemote !== null && fetchingRemote !== '*'}
              >
                {fetchingRemote === '*' ? 'Fetching all… (cancel)' : 'Fetch all'}
              </button>
            )}
            <ul className="remotes-panel-list">
              {remotes.map((r) => (
                <li
                  key={r.name}
                  className="remote-row"
                  title={r.fetchUrl}
                  onContextMenu={rowMenu.open(remoteActions(r))}
                >
                  <Cloud size={14} strokeWidth={1.5} className="remote-row-icon" />
                  <span className="remote-row-name">{r.name}</span>
                  {hostLabel(r.fetchUrl) ? (
                    <span className="remote-row-host">{hostLabel(r.fetchUrl)}</span>
                  ) : (
                    <PathText path={r.fetchUrl} className="remote-row-path" />
                  )}
                  {unchecked?.[r.name] && (
                    <span
                      className="remote-row-unchecked"
                      title={`Git doesn't check this server's certificate: ${unchecked[r.name]}.`}
                    >
                      Certificate unchecked
                    </span>
                  )}
                  <RowActionButtons actions={remoteActions(r)} className="remote-row-actions" />
                </li>
              ))}
            </ul>
          </>
        )}
      </SidebarSection>
      {rowMenu.menu}
    </div>
  )
}

export default RemotesPanel

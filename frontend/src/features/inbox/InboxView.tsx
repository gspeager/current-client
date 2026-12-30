import clsx from 'clsx'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useRovingRows } from '../../lib/useRovingRows'
import {
  Bell,
  Check,
  CircleDot,
  CircleX,
  Clock,
  RefreshCw,
  Rocket,
  Eye,
  FileDiff,
  GitMerge,
  MessageSquare,
  TriangleAlert,
  Upload,
  X,
  type LucideIcon,
} from 'lucide-react'
import Chevron from '../../components/controls/Chevron'
import { HostService, InboxService, type InboxRepo, type InboxRow } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { plural } from '../../lib/plural'
import { relativeTime } from '../../lib/relativeTime'
import { useAsyncData } from '../../lib/useAsyncData'
import { useClockTick } from '../../lib/useClockTick'
import './InboxView.scss'

export type InboxTarget =
  | { path: string; kind: 'changes' }
  | { path: string; kind: 'branch'; branch: string }
  | { path: string; kind: 'change'; number: number }
  | { path: string; kind: 'issue'; key: string }
  // A to-do about something the app has no view for, such as a commit or a
  // release: the host's page.
  | { path: string; kind: 'host'; url: string }
  | { path: string; kind: 'clean-up' }

interface InboxViewProps {
  paths: string[]
  // The repository whose group starts open; the rest start folded.
  activePath?: string | null
  // Rows are read again when this changes; opening the view fetches nothing.
  refreshKey: unknown
  onGo: (target: InboxTarget) => void
  // Called after a group's own Refresh, so the rest of the app re-reads too.
  onRefreshed?: () => void
  onClose?: () => void
}

const ICONS: Record<string, LucideIcon> = {
  dirty: FileDiff,
  operation: GitMerge,
  unpushed: Upload,
  stale: Clock,
  merged: Check,
  conflict: TriangleAlert,
  review: Eye,
  'changes-requested': MessageSquare,
  'ci-failed': CircleX,
  assigned: CircleDot,
  todo: Bell,
  undeployed: Rocket,
}

function targetOf(path: string, row: InboxRow): InboxTarget {
  switch (row.kind) {
    case 'dirty':
    case 'operation':
      return { path, kind: 'changes' }
    case 'review':
    case 'changes-requested':
    case 'ci-failed':
      return { path, kind: 'change', number: row.number }
    case 'assigned':
      return { path, kind: 'issue', key: row.key }
    case 'undeployed':
      return { path, kind: 'host', url: row.webUrl }
    case 'todo':
      if (row.number > 0) return { path, kind: 'change', number: row.number }
      if (row.key) return { path, kind: 'issue', key: row.key }
      return { path, kind: 'host', url: row.webUrl }
    default:
      return { path, kind: 'branch', branch: row.branch }
  }
}

// Three questions, in the order they matter: what waits on the user, what of
// theirs is in flight, and what could be tidied.
const GROUPS: { name: string; kinds: string[] }[] = [
  { name: 'Waiting', kinds: ['review', 'changes-requested', 'ci-failed', 'todo'] },
  { name: 'In progress', kinds: ['dirty', 'operation', 'conflict', 'unpushed', 'assigned', 'undeployed'] },
  { name: 'Tidy up', kinds: ['merged', 'stale'] },
]

const groupOf = (kind: string) => GROUPS.find((g) => g.kinds.includes(kind)) ?? GROUPS[1]

interface RowText {
  // A pull request's or issue's.
  number?: string
  subject: string
  isBranch?: boolean
  reason: string
}

// What the row says, and why it is here.
function describe(row: InboxRow): RowText {
  const change = { number: `${row.prefix}${row.number}`, subject: row.title }
  const branch = { subject: row.branch, isBranch: true }
  switch (row.kind) {
    case 'dirty':
      return { subject: plural(row.count, 'changed file'), reason: 'uncommitted' }
    case 'operation':
      return {
        subject: `${row.detail} in progress`,
        reason: row.count > 0 ? plural(row.count, 'conflicted file') : 'ready to continue',
      }
    case 'unpushed':
      return { ...branch, reason: plural(row.count, 'unpushed commit') }
    case 'stale':
      return { ...branch, reason: `no commits in ${plural(row.count, 'day')}` }
    case 'merged':
      return { ...branch, reason: `merged into ${row.detail}` }
    case 'conflict':
      return { ...branch, reason: `would conflict in ${row.detail}` }
    case 'review':
      return { ...change, reason: 'review requested' }
    case 'changes-requested':
      return { ...change, reason: `changes requested by ${row.detail}` }
    case 'ci-failed':
      return { ...change, reason: 'CI failed' }
    case 'undeployed':
      return { ...change, reason: `merged, not on ${row.detail} yet` }
    case 'assigned':
      return {
        number: `${/^\d+$/.test(row.key) ? '#' : ''}${row.key}`,
        subject: row.title,
        reason: row.detail ? `assigned, ${row.detail}` : 'assigned',
      }
    case 'todo':
      return {
        ...(row.number > 0 ? change : { number: row.key && `#${row.key}`, subject: row.title }),
        reason: row.detail,
      }
    default:
      return { subject: row.title || row.branch, reason: row.kind }
  }
}

// Everything waiting on the user across the open repositories: local facts from
// Git, host facts from the last refresh's cache, each row a jump to it.
function InboxView({ paths, activePath = null, refreshKey, onGo, onRefreshed, onClose }: InboxViewProps) {
  const setRows = useRovingRows('.inbox-row')
  const [aside, setAside] = useState<HTMLElement | null>(null)
  const focusedOnOpen = useRef(false)
  useClockTick()
  const key = paths.join('\n')
  // Showing the rows counts as seeing them: the header's badge clears.
  const { data: repos, error } = useAsyncData(() => (key ? InboxService.Rows(key.split('\n'), true) : null), [key], {
    refreshKey,
    keepData: true,
  })
  const total = useMemo(() => (repos ?? []).reduce((n, r) => n + r.rows.length, 0), [repos])
  // Only the open repository starts expanded, so many repositories with
  // work waiting stay a short list of headers; a header click overrides.
  const [folded, setFolded] = useState<Record<string, boolean>>({})
  const isOpen = (path: string) => folded[path] ?? path === activePath

  useEffect(() => setRows(aside), [aside, setRows])
  useLayoutEffect(() => aside?.focus({ preventScroll: true }), [aside])
  // What the scrim covers can't be seen, so focus doesn't go there either.
  useEffect(() => {
    const covered = [...(aside?.parentElement?.children ?? [])].filter(
      (el) => el !== aside && !el.classList.contains('inbox-scrim'),
    )
    for (const el of covered) el.setAttribute('inert', '')
    return () => {
      for (const el of covered) el.removeAttribute('inert')
    }
  }, [aside])
  // Then to the first row, so the arrows work as soon as there are rows.
  useEffect(() => {
    if (focusedOnOpen.current || !repos || !aside) return
    focusedOnOpen.current = true
    requestAnimationFrame(() => {
      if (document.activeElement === aside) aside.querySelector<HTMLElement>('.inbox-row')?.focus()
    })
  }, [repos, aside])

  return (
    <aside ref={setAside} className="inbox" data-pane="inbox" aria-label="Inbox" tabIndex={-1}>
      <header className="inbox-header">
        <h2 className="inbox-title">Inbox</h2>
        {(!repos || total === 0) && <span className="inbox-summary">{repos ? 'Nothing waiting' : 'Looking…'}</span>}
        <span className="inbox-spacer" />
        {onClose && (
          <button type="button" className="inbox-close" onClick={onClose} aria-label="Close Inbox" title="Close Inbox">
            <X size={16} strokeWidth={1.75} />
          </button>
        )}
      </header>
      {error && <p className="inbox-error">Could not read the repositories: {error}</p>}
      {paths.length === 0 && <p className="inbox-hint">Open a repository to see what waits in it.</p>}
      {repos?.map((repo) => (
        <InboxRepoSection
          key={repo.path}
          repo={repo}
          open={isOpen(repo.path)}
          onToggle={() => setFolded((f) => ({ ...f, [repo.path]: !isOpen(repo.path) }))}
          onGo={onGo}
          onRefreshed={onRefreshed}
        />
      ))}
    </aside>
  )
}

interface InboxRepoSectionProps {
  repo: InboxRepo
  open: boolean
  onToggle: () => void
  onGo: (target: InboxTarget) => void
  onRefreshed?: () => void
}

function InboxRepoSection({ repo, open, onToggle, onGo, onRefreshed }: InboxRepoSectionProps) {
  const fresh = repo.rows.filter((row) => row.new).length
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const [doneError, setDoneError] = useState<string | null>(null)
  // A host that is on but hasn't been refreshed this session: its rows
  // aren't empty, they aren't known yet, and this is the one place the
  // Inbox offers a request, on a click.
  const unrefreshed = repo.hostEnabled && !repo.fetchedAt
  // The one write the Inbox makes, on the host's own to-do list; the row
  // goes once the host agrees.
  const markDone = (row: InboxRow) => {
    setDoneError(null)
    InboxService.MarkDone(repo.path, row.todoId)
      .then(() => onRefreshed?.())
      .catch((err: unknown) => setDoneError(errorMessage(err)))
  }
  const refresh = () => {
    setRefreshing(true)
    setRefreshError(null)
    HostService.Refresh(repo.path)
      .then(() => onRefreshed?.())
      .catch((err: unknown) => setRefreshError(errorMessage(err)))
      .finally(() => setRefreshing(false))
  }
  return (
    <section className="inbox-repo" aria-label={repo.name}>
      <h3 className="inbox-repo-name">
        <button type="button" className="inbox-repo-toggle" aria-expanded={open} onClick={onToggle}>
          <Chevron open={open} />
          {repo.name}
          <span className="inbox-repo-count">{plural(repo.rows.length, 'item')}</span>
          {fresh > 0 && <span className="inbox-repo-new">· {fresh} new</span>}
        </button>
        {repo.fetchedAt && (
          <span className="inbox-repo-age">host checked {relativeTime(new Date(repo.fetchedAt))}</span>
        )}
      </h3>
      {repo.error && <p className="inbox-error">{repo.error}</p>}
      {open && unrefreshed && (
        <p className="inbox-hint inbox-unrefreshed">
          {refreshing ? 'Refreshing…' : 'Host not read yet.'}
          {!refreshing && (
            <button type="button" className="inbox-refresh" onClick={refresh}>
              <RefreshCw size={12} strokeWidth={1.75} />
              Refresh
            </button>
          )}
        </p>
      )}
      {refreshError && <p className="inbox-error">Could not refresh: {refreshError}</p>}
      {open && repo.notice && <p className="inbox-hint">{repo.notice}</p>}
      {doneError && <p className="inbox-error">Could not mark it done: {doneError}</p>}
      {open && !repo.error && !unrefreshed && repo.rows.length === 0 && <p className="inbox-hint">Nothing waiting.</p>}
      {open &&
        GROUPS.map((group) => {
          const rows = repo.rows.filter((row) => groupOf(row.kind) === group)
          if (rows.length === 0) return null
          const tidyUp = group.name === 'Tidy up'
          return (
            <section
              key={group.name}
              className={clsx('inbox-group', tidyUp && 'inbox-group-quiet')}
              aria-label={`${repo.name}: ${group.name}`}
            >
              <h4 className="inbox-group-label">
                {group.name}
                <span className="inbox-group-count">{rows.length}</span>
                {tidyUp && (
                  <button
                    type="button"
                    className="inbox-group-action"
                    onClick={() => onGo({ path: repo.path, kind: 'clean-up' })}
                  >
                    Clean up…
                  </button>
                )}
              </h4>
              <ul className="inbox-rows">
                {rows.map((row, i) => {
                  const Icon = ICONS[row.kind] ?? CircleDot
                  const { number, subject, isBranch, reason } = describe(row)
                  const label = [number, subject].filter(Boolean).join(' ')
                  return (
                    <li key={`${row.kind}-${row.branch}-${row.number}-${row.key}-${i}`} className="inbox-item">
                      <button
                        type="button"
                        className={`inbox-row inbox-row-${row.kind}`}
                        onClick={() => onGo(targetOf(repo.path, row))}
                        title={`${label} · ${reason}`}
                      >
                        {row.new && <span className="inbox-row-new" role="img" aria-label="new" />}
                        <Icon size={14} strokeWidth={1.75} className="inbox-row-icon" />
                        <span className="inbox-row-text">
                          <span className={clsx('inbox-row-subject', isBranch && 'inbox-row-branch')}>
                            {number && <span className="inbox-row-number">{number}</span>} {subject}
                          </span>
                          <span className="inbox-row-reason" title={reason}>
                            {reason}
                          </span>
                        </span>
                      </button>
                      {row.todoId && (
                        <button
                          type="button"
                          className="inbox-row-done"
                          onClick={() => markDone(row)}
                          aria-label={`Mark done: ${label}`}
                          title="Mark done on the host"
                        >
                          <Check size={12} strokeWidth={1.75} />
                          Done
                        </button>
                      )}
                    </li>
                  )
                })}
              </ul>
            </section>
          )
        })}
    </section>
  )
}

export default InboxView

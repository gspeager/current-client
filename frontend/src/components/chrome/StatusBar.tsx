import { operationNoun } from '../../lib/conflictWords'
import {
  BookOpen,
  CircleCheck,
  CloudOff,
  Keyboard,
  Plug,
  SquareTerminal,
  TriangleAlert,
  Undo2,
  Unplug,
} from 'lucide-react'
import { System } from '@wailsio/runtime'
import { PlatformService, type HostStatusInfo } from '@current-client-bindings/app'
import type { ActionResult } from '../../lib/actionResult'
import { baseName, tildePath } from '../../lib/paths'
import { relativeTime } from '../../lib/relativeTime'
import { useCopyToClipboard } from '../../lib/useCopyToClipboard'
import { useAsyncData } from '../../lib/useAsyncData'
import { useBranchStatus } from '../../lib/useBranchStatus'
import { useHostStatus, type HostIndicator } from '../../lib/useHostIndicator'
import { useTracker } from '../../lib/issuePanel'
import { useOpenReadThrough } from '../../lib/readThrough'
import { readingText, useReadingProgress } from '../../lib/useReadingProgress'
import { capitalize } from '../../lib/text'
import './StatusBar.scss'

interface StatusBarProps {
  operation?: string | null
  // The last action's outcome, until the next one or a repository switch.
  result?: ActionResult | null
  onUndo?: () => void
  repoPath: string
  repoVersion: number
  // Where the view itself shows how much is read, of a branch that may be another.
  hideReading?: boolean
  // Changes with the working tree and when a Read through closes.
  readingKey?: unknown
  gitVersion: string | null
  // False in a build without host integration.
  integrations?: boolean
  integration?: HostIndicator | null
  lastFetchedAt?: Date | null
  offline?: boolean
  // Why the organization's policy file can't be read, or "".
  policyError?: string
  onOpenSettings?: (section: string) => void
  onToggleTerminal?: () => void
  onOpenShortcuts?: () => void
}

function StatusBar({
  operation = null,
  result = null,
  onUndo,
  onToggleTerminal,
  onOpenShortcuts,
  repoPath,
  repoVersion,
  hideReading = false,
  readingKey,
  gitVersion,
  integrations = false,
  integration = null,
  lastFetchedAt = null,
  offline = false,
  policyError = '',
  onOpenSettings,
}: StatusBarProps) {
  const status = useBranchStatus(repoPath, repoVersion)
  const readThrough = useOpenReadThrough()
  const branchRef = status?.current && !status.detachedAt ? `refs/heads/${status.current}` : null
  const reading = useReadingProgress(repoPath, branchRef ? { ref: branchRef } : null, readingKey)
  const { data: appVersion } = useAsyncData(() => PlatformService.AppVersion(), [])
  const { data: home } = useAsyncData(() => (System.IsWindows() ? null : PlatformService.HomeDir()), [])
  const { copied, copy } = useCopyToClipboard()
  const tracker = useTracker()
  const trackerHost = tracker?.reading ? tracker.hostName : null
  const trackerStatus = useHostStatus(trackerHost)
  const openConnections = onOpenSettings && (() => onOpenSettings('Network'))
  const fetched = lastFetchedAt ? `fetched ${relativeTime(lastFetchedAt)}` : 'not fetched yet'
  const branchLabel =
    status &&
    (status.detachedAt
      ? `HEAD detached at ${status.detachedAt}`
      : status.upstream
        ? `${status.current} → ${status.upstream}`
        : status.current)

  return (
    <footer className="status-bar">
      <span className="status-bar-ready" role="status">
        {operation ? <TriangleAlert size={13} /> : <CircleCheck size={13} />}
        {operation ? (
          `${capitalize(operationNoun(operation))} in progress`
        ) : result ? (
          <span key={result.text} className="status-bar-result">
            {result.text}
          </span>
        ) : (
          'Ready'
        )}
      </span>
      {!operation && result?.undoable && onUndo && (
        <button type="button" className="status-bar-button" onClick={onUndo}>
          <Undo2 size={12} strokeWidth={1.75} />
          Undo
        </button>
      )}
      {branchLabel && <span className="status-bar-branch">{branchLabel}</span>}
      {branchRef && reading?.committed && !operation && !hideReading && (
        <button
          type="button"
          className="status-bar-button status-bar-reading"
          title={`Read through ${reading.name} against ${reading.target}`}
          onClick={() => readThrough({ ref: branchRef })}
        >
          <BookOpen size={12} strokeWidth={1.75} />
          {readingText(reading)}
        </button>
      )}
      <div className="status-bar-spacer" />
      {onToggleTerminal && (
        <button type="button" className="status-bar-button" title="Terminal panel (Ctrl+`)" onClick={onToggleTerminal}>
          <SquareTerminal size={12} strokeWidth={1.75} />
          Terminal
        </button>
      )}
      {onOpenShortcuts && (
        <button type="button" className="status-bar-button" title="Keyboard shortcuts (?)" onClick={onOpenShortcuts}>
          <Keyboard size={12} strokeWidth={1.75} />
          Shortcuts
        </button>
      )}
      {policyError && onOpenSettings && (
        <button
          type="button"
          className="status-bar-button status-bar-policy"
          title={`The organization policy can’t be read, so its limits aren’t in effect. ${policyError}`}
          onClick={() => onOpenSettings('Network')}
        >
          <TriangleAlert size={12} strokeWidth={1.75} />
          Policy not in effect
        </button>
      )}
      {offline &&
        (openConnections ? (
          <button
            type="button"
            className="status-bar-button"
            title="Every connection is refused. Turn it off in Settings → Network."
            onClick={openConnections}
          >
            <CloudOff size={12} strokeWidth={1.75} />
            Offline
          </button>
        ) : (
          <span>Offline</span>
        ))}
      {openConnections ? (
        <button
          type="button"
          className="status-bar-button"
          title="This session's connections, in Settings → Network."
          onClick={openConnections}
        >
          {fetched}
        </button>
      ) : (
        <span>{fetched}</span>
      )}
      {integration || trackerHost ? (
        <span className="status-bar-api-label">
          <Plug size={12} strokeWidth={1.75} aria-hidden="true" />
          Integrations on
        </span>
      ) : (
        integrations &&
        onOpenSettings && (
          <button
            type="button"
            className="status-bar-button"
            title="No host or issue tracker API is contacted for this repository. Turn one on in Settings → Integrations."
            onClick={() => onOpenSettings('Integrations')}
          >
            <Unplug size={12} strokeWidth={1.75} />
            Integrations off
          </button>
        )
      )}
      {integration && (
        <ServiceItem
          name={integration.apiHost}
          status={integration.status}
          about={`Integration is on for ${integration.host.hostname}. Its API is contacted on a fetch or refresh, and for what is on screen.`}
          onOpen={openConnections}
        />
      )}
      {trackerHost && (
        <ServiceItem
          name={trackerHost}
          status={trackerStatus}
          about={`Integration is on for the issue tracker ${trackerHost}. Its API is contacted on a refresh, when an issue opens, and for the titles of keys on screen.`}
          onOpen={openConnections}
        />
      )}
      <button
        type="button"
        className="status-bar-repo-path"
        onClick={() => copy(repoPath)}
        aria-label={`Copy ${repoPath}`}
        title={tildePath(repoPath, home ?? '')}
      >
        {copied ? 'Copied' : baseName(repoPath)}
      </button>
      {gitVersion && <span className="status-bar-version">git {gitVersion}</span>}
      {appVersion && <span className="status-bar-version">Current Client {appVersion}</span>}
    </footer>
  )
}

// One service that is on: its name, and a dot while a request is in flight. The
// budget and when it was last asked are in the tooltip, so two services fit a
// narrow window.
function ServiceItem({
  name,
  status,
  about,
  onOpen,
}: {
  name: string
  status: HostStatusInfo | null
  about: string
  onOpen?: () => void
}) {
  return (
    <button
      type="button"
      className={status?.inFlight ? 'status-bar-host status-bar-host-busy' : 'status-bar-host'}
      onClick={onOpen}
      aria-label={`${name}, integration on`}
      title={`${about}\n${hostRequestLabel(status)}\nOpens this session's connections.`}
    >
      <span className="status-bar-host-name">{name}</span>
      <span className="status-bar-host-dot" />
    </button>
  )
}

function hostRequestLabel(status: HostStatusInfo | null): string {
  const parts: string[] = []
  if (status?.limit) {
    parts.push(`${status.remaining} of ${status.limit} requests left`)
    if (status.remaining === 0 && status.resetAt) {
      parts.push(`resets at ${new Date(status.resetAt).toLocaleTimeString([], { timeStyle: 'short' })}`)
    }
  }
  if (status?.inFlight) parts.push('request in flight')
  else if (status?.lastRequest) parts.push(`last request ${relativeTime(new Date(status.lastRequest))}`)
  else parts.push('no requests yet')
  return parts.join(' · ')
}

export default StatusBar

import { useState } from 'react'
import { PanelRight, TriangleAlert } from 'lucide-react'
import { HostService } from '@current-client-bindings/app'
import { useDialogs } from '../../lib/useDialogs'
import ChangeMarker from '../../components/git/ChangeMarker'
import ChangeStateLabel from '../../components/git/ChangeStateLabel'
import CIMark from '../host-changes/CIMark'
import { ciLabel } from '../../components/git/CIIcon'
import { createChangeFor } from '../../lib/createChange'
import { ignoreDecorativeFailure } from '../../lib/errors'
import { hostName, openWebPage } from '../../lib/hostPages'
import { useHostLinks } from '../../lib/useHostLinks'
import { useAsyncData } from '../../lib/useAsyncData'
import { useReviewThreads } from '../../lib/useReviewThreads'
import { capitalize } from '../../lib/text'
import './CurrentChangeSection.scss'

interface CurrentChangeSectionProps {
  repoPath: string
  // Changes when the repository moves or a host list is refreshed.
  refreshKey: unknown
  onOpenChange?: (number: number) => void
  // Opens a file in Changes, for the first unresolved thread.
  onOpenFile?: (path: string) => void
  // Opens the in-app create form; without it the host's form is used.
  onCreateChange?: (branch: string) => void
  // Pushes the branch with an upstream, then opens the create form.
  onPushToCreate?: () => void
}

// The checked-out branch's merge request / pull request, read from the
// cache: the summary when it has one, else one row that leads to creating it.
function CurrentChangeSection({
  repoPath,
  refreshKey,
  onOpenChange,
  onOpenFile,
  onCreateChange,
  onPushToCreate,
}: CurrentChangeSectionProps) {
  const [checks, setChecks] = useState(0)
  const [checking, setChecking] = useState(false)
  const { data } = useAsyncData(() => HostService.CurrentChange(repoPath), [repoPath], {
    refreshKey: `${refreshKey}:${checks}`,
    keepData: true,
  })
  const { data: forecast } = useAsyncData(() => HostService.Forecast(repoPath), [repoPath], {
    refreshKey,
    keepData: true,
  })
  const reviewThreads = useReviewThreads(repoPath, refreshKey)
  const firstThreadPath = Object.keys(reviewThreads.counts).find((path) => (reviewThreads.counts[path] ?? 0) > 0)
  const { confirm } = useDialogs()
  const hostLinks = useHostLinks(repoPath)
  if (!data?.enabled) return null

  const change = data.change
  const conflicts = forecast?.enabled ? (forecast.conflicts ?? []) : []
  const kind = capitalize(data.kind || 'pull request')
  const createChange = () => createChangeFor(confirm, repoPath, data.branch, onCreateChange)

  const forecastBlock = forecast?.enabled && conflicts.length > 0 && (
    <div className="current-change-forecast" aria-label="Conflict forecast">
      <ul className="current-change-conflicts">
        {conflicts.map((c) => (
          <li key={c.number}>
            <TriangleAlert size={12} strokeWidth={1.75} className="current-change-conflict-icon" />
            <button
              type="button"
              className="current-change-conflict"
              onClick={() => (onOpenChange ? onOpenChange(c.number) : openWebPage(c.webUrl))}
              title={c.title}
            >
              Conflicts with {c.prefix}
              {c.number}
              {c.author ? ` by ${c.author}` : ''} in{' '}
              <span className="current-change-conflict-files">{c.files.join(', ')}</span>
            </button>
          </li>
        ))}
      </ul>
      {forecast.checked < forecast.total && (
        <span className="current-change-forecast-cap">
          {forecast.checked} of {forecast.total} checked
        </span>
      )}
    </div>
  )

  if (!change) {
    if (!data.proposable && conflicts.length === 0) return null
    // Without an upstream there is nothing on the host to open a change from.
    const row = !data.proposable ? null : !data.checked && data.upstream ? (
      <button
        type="button"
        className="current-change-row"
        disabled={checking}
        onClick={() => {
          setChecking(true)
          void HostService.Refresh(repoPath)
            .catch(ignoreDecorativeFailure)
            .finally(() => {
              setChecking(false)
              setChecks((n) => n + 1)
            })
        }}
      >
        <span className="current-change-row-text">
          {checking ? (
            'Checking…'
          ) : (
            <span className="current-change-row-action">Check {hostLinks ? hostName(hostLinks) : 'the host'}</span>
          )}
        </span>
      </button>
    ) : data.upstream ? (
      <button type="button" className="current-change-row" onClick={() => void createChange()}>
        <span className="current-change-row-text">
          None open <span className="current-change-row-sep">·</span>{' '}
          <span className="current-change-row-action">Create…</span>
        </span>
      </button>
    ) : (
      <button type="button" className="current-change-row" onClick={onPushToCreate} disabled={!onPushToCreate}>
        <span className="current-change-row-text">Push to create</span>
      </button>
    )
    return (
      <section className="current-change-slot" aria-label={`${kind} for ${data.branch}`}>
        {row && <p className="current-change-slot-title">{kind}</p>}
        {row}
        {forecastBlock}
      </section>
    )
  }

  const state = change.draft ? 'draft' : change.state
  return (
    <section className="current-change" aria-label={`${kind} for ${data.branch}`}>
      <div className="current-change-title">
        <ChangeMarker change={change} plain />
        <span className="current-change-title-text" title={change.title}>
          {change.title}
        </span>
        {onOpenChange && (
          <button
            type="button"
            className="current-change-button"
            aria-label="Details"
            title="Details"
            onClick={() => onOpenChange(change.number)}
          >
            <PanelRight size={14} strokeWidth={1.75} />
          </button>
        )}
      </div>
      <div className="current-change-facts">
        {state && state !== 'open' && <ChangeStateLabel state={state} />}
        {data.ci && (
          <span className="current-change-ci">
            <CIMark repoPath={repoPath} mark={data.ci} />
            {data.failedJobs?.length ? `failed: ${data.failedJobs.join(', ')}` : ciLabel(data.ci.status)}
          </span>
        )}
        {change.unresolvedThreads > 0 &&
          (onOpenFile && firstThreadPath ? (
            <button
              type="button"
              className="current-change-threads current-change-threads-link"
              onClick={() => onOpenFile(firstThreadPath)}
            >
              {change.unresolvedThreads} unresolved
            </button>
          ) : (
            <span className="current-change-threads">{change.unresolvedThreads} unresolved</span>
          ))}
      </div>
      {forecastBlock}
    </section>
  )
}

export default CurrentChangeSection

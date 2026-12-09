import { useContext, useState } from 'react'
import { useInterval } from 'usehooks-ts'
import { PlatformService } from '@current-client-bindings/app'
import type { Entry } from '@current-client-bindings/internal/ledger'
import { useAsyncData } from '../../lib/useAsyncData'
import { useCopyToClipboard } from '../../lib/useCopyToClipboard'
import SettingsRow, { SettingsSectionContext } from './SettingsRow'
import './ConnectionsSection.scss'

const POLL_MS = 5_000

const time = (entry: Entry) => new Date(entry.at).toLocaleTimeString([], { timeStyle: 'medium' })
const startedBy = (entry: Entry) => (entry.automatic ? 'Timer' : 'Action')

function asText(entries: Entry[]): string {
  return entries.map((e) => [time(e), e.kind, e.destination, e.action, e.outcome, startedBy(e)].join('\t')).join('\n')
}

// Read while Settings shows Network, every few seconds; the list itself is
// kept by Go in memory only.
function ConnectionsSection() {
  const visible = useContext(SettingsSectionContext) === 'Network'
  const [tick, setTick] = useState(0)
  useInterval(() => setTick((n) => n + 1), visible ? POLL_MS : null)
  const { data: entries } = useAsyncData(() => (visible ? PlatformService.Connections() : null), [visible], {
    refreshKey: tick,
    keepData: true,
  })
  const { copied, copy } = useCopyToClipboard()

  return (
    <SettingsRow
      label="Connections"
      stacked
      hint="Every host and tracker request, every Git command that can reach a remote, and Check for updates, this session, newest first. Kept in memory only, the latest 1,000, and gone when the app quits. In a partial clone Git can also fetch on its own, which isn't listed."
    >
      {!entries?.length ? (
        <p className="settings-hint">Nothing contacted yet.</p>
      ) : (
        <div className="connections">
          <div className="settings-actions">
            <button type="button" className="settings-button" onClick={() => copy(asText(entries))}>
              {copied ? 'Copied' : 'Copy as text'}
            </button>
          </div>
          <table className="connections-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Destination</th>
                <th scope="col">Request</th>
                <th scope="col">Result</th>
                <th scope="col">Started by</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr key={index}>
                  <td>{time(entry)}</td>
                  <td title={entry.destination}>{entry.destination}</td>
                  <td title={entry.action}>{entry.action}</td>
                  <td>{entry.outcome}</td>
                  <td>{startedBy(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SettingsRow>
  )
}

export default ConnectionsSection

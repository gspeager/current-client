import type { Report } from '@current-client-bindings/core/rework'
import PathText from '../../components/git/PathText'
import { plural } from '../../lib/plural'
import OverviewSection from './OverviewSection'
import './Rework.scss'

const MOST_FILES = 20

interface ReworkProps {
  report: Report | null
  error: string | null
  whole?: boolean
  uncommitted: boolean
  listed: (path: string) => boolean
  onOpen: (path: string) => void
}

// Lines one commit wrote and a later commit in the range changed or removed, by
// file: where the change most needs a careful read. Moved lines don't count.
function Rework({ report, error, whole, uncommitted, listed, onOpen }: ReworkProps) {
  if (error) {
    return (
      <OverviewSection title="Rewritten along the way" summary="Could not read" whole={whole} open>
        <p className="changed-files-browser-error">{error}</p>
      </OverviewSection>
    )
  }
  if (!report || report.rewritten === 0) return null
  const files = report.files.slice(0, MOST_FILES)
  const widest = Math.max(...files.map((f) => Math.max(f.written, f.rewritten)))
  const summary = `${plural(report.rewritten, 'line')} of ${report.written.toLocaleString()} written, ${Math.round((report.rewritten / report.written) * 100)}%, in ${plural(report.files.length, 'file')}`
  return (
    <OverviewSection title="Rewritten along the way" summary={summary} whole={whole} open={false}>
      <p className="rework-heads" aria-hidden="true">
        <span>File</span>
        <span>Kept and rewritten</span>
        <span>Rewritten</span>
        <span>Commits</span>
      </p>
      <ul className="read-through-note-list">
        {files.map((f) => {
          const kept = Math.max(f.written - f.rewritten, 0)
          return (
            <li key={f.path}>
              <button
                type="button"
                className="rework-file"
                disabled={!listed(f.path)}
                onClick={() => onOpen(f.path)}
                aria-label={`${f.path}: ${f.rewritten} of ${plural(f.written, 'line')} written rewritten, across ${plural(f.commits, 'commit')}`}
              >
                <PathText path={f.path} className="rework-path" />
                <span className="rework-bar" aria-hidden="true">
                  <span className="rework-kept" style={{ width: `${(kept / widest) * 100}%` }} />
                  <span className="rework-rewritten" style={{ width: `${(f.rewritten / widest) * 100}%` }} />
                </span>
                <span className="rework-count">{f.rewritten}</span>
                <span className="rework-commit-total">{f.commits}</span>
              </button>
            </li>
          )
        })}
        {report.files.length > files.length && (
          <li className="rework-left-out">{plural(report.files.length - files.length, 'more file')}</li>
        )}
      </ul>
      {report.capped && (
        <p className="changed-files-browser-hint">Only the newest {report.commits.length} commits were read.</p>
      )}
      {uncommitted && (
        <p className="changed-files-browser-hint rework-uncounted">Uncommitted changes aren't counted.</p>
      )}
    </OverviewSection>
  )
}

export default Rework

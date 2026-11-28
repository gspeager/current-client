import type { Report } from '@current-client-bindings/core/rework'
import PathText from '../../components/git/PathText'
import { plural } from '../../lib/plural'
import { shortSha } from '../../lib/text'
import OverviewHeading from './OverviewHeading'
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

// Lines the range wrote and then changed again before its end: where it most
// needs a careful read.
function Rework({ report, error, whole, uncommitted, listed, onOpen }: ReworkProps) {
  if (error) {
    return (
      <section className="read-through-notes" aria-label="Rewritten along the way">
        <OverviewHeading whole={whole}>Rewritten along the way</OverviewHeading>
        <p className="changed-files-browser-error">{error}</p>
      </section>
    )
  }
  if (!report || report.rewritten === 0) return null
  const files = report.files.slice(0, MOST_FILES)
  const widest = Math.max(...files.map((f) => Math.max(f.written, f.rewritten)))
  const most = Math.max(...report.commits.map((c) => c.rewritten))
  return (
    <section className="read-through-notes" aria-label="Rewritten along the way">
      <OverviewHeading whole={whole}>Rewritten along the way</OverviewHeading>
      <p className="rework-about">
        Lines one commit wrote and a later commit in this range changed or removed. Moved lines don't count.
      </p>
      <h4 className="read-through-subgroup">By commit</h4>
      <ol
        className="rework-commits"
        aria-label={`Lines rewritten by each of ${plural(report.commits.length, 'commit')}`}
      >
        {report.commits.map((c) => (
          <li
            key={c.sha}
            className="rework-commit"
            title={c.subject}
            aria-label={`${shortSha(c.sha)}, ${plural(c.rewritten, 'line')} rewritten: ${c.subject}`}
          >
            <span className="rework-commit-count">{c.rewritten || ''}</span>
            <span className="rework-commit-track">
              <span className="rework-commit-bar" style={{ height: `${(c.rewritten / most) * 100}%` }} />
            </span>
            <span className="rework-commit-sha">{shortSha(c.sha)}</span>
          </li>
        ))}
      </ol>
      <h4 className="read-through-subgroup">By file</h4>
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
    </section>
  )
}

export default Rework

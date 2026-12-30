import { Check, Pencil, X } from 'lucide-react'
import PathText from '../../components/git/PathText'
import type { useRepositoryLifecycle } from './useRepositoryLifecycle'
import { useRecentSummaries } from './useRecentSummaries'
import './RecentRepoGrid.scss'

interface RecentRepoGridProps {
  repo: ReturnType<typeof useRepositoryLifecycle>
  // Narrows the cards by name or path.
  query?: string
}

function Sparkline({ activity }: { activity: number[] }) {
  const max = Math.max(1, ...activity)
  return (
    <div className="repo-card-sparkline" aria-hidden="true">
      {activity.map((count, i) => (
        <span key={i} className="repo-card-sparkline-bar" style={{ height: `${(count / max) * 100}%` }} />
      ))}
    </div>
  )
}

// The recent repositories as cards: name, state, path, branch, with the
// ones already open badged.
function RecentRepoGrid({ repo, query = '' }: RecentRepoGridProps) {
  const q = query.trim().toLowerCase()
  const summaries =
    useRecentSummaries(repo.recentRepos)?.filter(
      (s) => !q || s.name.toLowerCase().includes(q) || s.path.toLowerCase().includes(q),
    ) ?? null

  if (repo.recentRepos.length === 0) return <p className="repo-grid-hint">No recent repositories.</p>
  if (summaries === null) return <p className="repo-grid-hint">Loading…</p>
  if (summaries.length === 0) return <p className="repo-grid-hint">No repository matches.</p>

  return (
    <div className="repo-card-grid">
      {summaries.map((summary) => {
        const open = repo.tabs.includes(summary.path)
        return (
          // The remove button sits beside the card, since a button can't contain one.
          <div key={summary.path} className="repo-card-wrap">
            <button
              type="button"
              className="repo-card"
              onClick={() => repo.openRecent(summary.path)}
              disabled={!summary.available}
              title={summary.path}
            >
              <div className="repo-card-header">
                <span className="repo-card-name">{summary.name}</span>
                {open && <span className="repo-card-open">open</span>}
              </div>
              <PathText path={summary.path} className="repo-card-path" />
              {summary.available ? (
                <>
                  <div className="repo-card-meta">
                    <span className="repo-card-branch">{summary.currentBranch}</span>
                    {summary.ahead > 0 && <span className="repo-card-ahead">↑{summary.ahead}</span>}
                    {summary.behind > 0 && <span className="repo-card-behind">↓{summary.behind}</span>}
                    <span className={summary.dirty > 0 ? 'repo-card-dirty' : 'repo-card-clean'}>
                      {summary.dirty > 0 ? (
                        <Pencil size={11} strokeWidth={2} aria-hidden="true" />
                      ) : (
                        <Check size={12} strokeWidth={2} aria-hidden="true" />
                      )}
                      {summary.dirty > 0 ? `${summary.dirty} uncommitted` : 'clean'}
                    </span>
                  </div>
                  <Sparkline activity={summary.activity} />
                </>
              ) : (
                <span className="repo-card-unavailable">Not found</span>
              )}
            </button>
            <button
              type="button"
              className="repo-card-remove"
              onClick={() => repo.removeRecent(summary.path)}
              aria-label={`Remove ${summary.name} from recent`}
              title="Remove from recent"
            >
              <X size={14} strokeWidth={1.75} />
            </button>
          </div>
        )
      })}
    </div>
  )
}

export default RecentRepoGrid

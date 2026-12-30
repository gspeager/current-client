import clsx from 'clsx'
import { useState } from 'react'
import { TriangleAlert } from 'lucide-react'
import { HistoryService, type CommitInfo } from '@current-client-bindings/app'
import Modal from '../../components/chrome/Modal'
import { plural } from '../../lib/plural'
import { useAsyncData } from '../../lib/useAsyncData'
import { useBranchStatus } from '../../lib/useBranchStatus'
import { shortSha } from '../../lib/text'
import '../../components/chrome/dialog.scss'
import './ResetDialog.scss'

export type ResetMode = 'soft' | 'mixed' | 'hard'

interface ResetDialogProps {
  repoPath: string
  commit: CommitInfo
  onClose: () => void
  onReset: (mode: ResetMode) => void
}

const MODES: { mode: ResetMode; label: string; effect: string }[] = [
  { mode: 'soft', label: 'Soft', effect: 'The commits’ changes stay staged.' },
  {
    mode: 'mixed',
    label: 'Mixed',
    effect: 'The commits’ changes stay in the working tree, unstaged.',
  },
  {
    mode: 'hard',
    label: 'Hard',
    effect: 'The commits’ changes are discarded, along with any uncommitted work. A snapshot goes to Recover first.',
  },
]

// Commits listed by name before the rest are counted.
const LISTED = 3

// Moves the checked-out branch to a commit, one of three ways; the Undo dialog's
// shape: what happens, then the git it is the same as.
function ResetDialog({ repoPath, commit, onClose, onReset }: ResetDialogProps) {
  const [mode, setMode] = useState<ResetMode>('mixed')
  const status = useBranchStatus(repoPath, 0)
  const sha = shortSha(commit.sha)
  const branch = status?.current || 'HEAD'
  const upstream = status?.upstream
  const { data: leaving } = useAsyncData(
    () => HistoryService.RangeCommits(repoPath, commit.sha, 'HEAD'),
    [repoPath, commit.sha],
  )
  const { data: unpushed } = useAsyncData(
    () => (upstream ? HistoryService.RangeCommits(repoPath, upstream, 'HEAD') : null),
    [repoPath, upstream],
  )
  const local = new Set(unpushed?.map((c) => c.sha))
  const pushed = unpushed ? (leaving ?? []).filter((c) => !local.has(c.sha)).length : 0

  return (
    <Modal title={`Reset to ${sha}`} onClose={onClose} className="dialog-panel reset-dialog">
      <div className="dialog-body">
        <p className="dialog-message">
          <span className="dialog-result">{branch}</span> moves to <span className="dialog-result">{sha}</span>{' '}
          <span className="reset-dialog-subject">{commit.subject}</span>.
        </p>
        {leaving && leaving.length > 0 && (
          <section className="reset-dialog-leaving" aria-label="Commits that leave the branch">
            <h3>
              {plural(leaving.length, 'commit')} {leaving.length === 1 ? 'leaves' : 'leave'}{' '}
              <span className="dialog-result">{branch}</span>
            </h3>
            <ul>
              {leaving.slice(0, LISTED).map((c) => (
                <li key={c.sha}>
                  <span className="reset-dialog-sha">{shortSha(c.sha)}</span>
                  <span className="reset-dialog-leaving-subject">{c.subject}</span>
                </li>
              ))}
              {leaving.length > LISTED && <li>{leaving.length - LISTED} more</li>}
            </ul>
            {pushed > 0 && (
              <p className="reset-dialog-pushed">
                <TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true" />
                {pushed} already on {upstream}, so the next push has to be a force-push.
              </p>
            )}
          </section>
        )}
        <div className="reset-dialog-modes" role="radiogroup" aria-label="Reset mode">
          {MODES.map((m) => (
            <label key={m.mode} className={clsx('reset-dialog-mode', mode === m.mode && 'reset-dialog-mode-on')}>
              <input
                type="radio"
                name="reset-mode"
                value={m.mode}
                checked={mode === m.mode}
                onChange={() => setMode(m.mode)}
              />
              <span className="reset-dialog-mode-text">
                <span className="reset-dialog-mode-label">{m.label}</span>
                <span className="reset-dialog-mode-effect">{m.effect}</span>
                <span className="reset-dialog-mode-git">
                  git reset --{m.mode} {sha}
                </span>
              </span>
            </label>
          ))}
        </div>
        <div className="dialog-actions">
          <button type="button" className="dialog-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className={
              mode === 'hard' ? 'dialog-button dialog-button-destructive' : 'dialog-button dialog-button-primary'
            }
            onClick={() => onReset(mode)}
          >
            Reset ({mode})
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default ResetDialog

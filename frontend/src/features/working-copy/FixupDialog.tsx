import { useState } from 'react'
import { CommitService, type FixupTargetInfo } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import Modal from '../../components/chrome/Modal'
import Checkbox from '../../components/forms/Checkbox'
import PathText from '../../components/git/PathText'
import { errorMessage } from '../../lib/errors'
import { plural } from '../../lib/plural'
import { shortSha } from '../../lib/text'
import { useAsyncData } from '../../lib/useAsyncData'
import { useStableValue } from '../../lib/useStableValue'
import '../../components/chrome/dialog.scss'
import { fixUp } from './fixUp'
import './FixupDialog.scss'

// Each is diffed and blamed.
const MOST_FILES = 200

export interface FixupRequest {
  paths: string[]
  staged: boolean
}

interface FixupDialogProps extends FixupRequest {
  repoPath: string
  onFixedUp: (result?: string) => void
  onClose: () => void
}

function FixupDialog({ repoPath, paths, staged, onFixedUp, onClose }: FixupDialogProps) {
  const read = useStableValue(paths.slice(0, MOST_FILES))
  const {
    data: targets,
    error,
    reload,
  } = useAsyncData(() => CommitService.GetFixupTargets(repoPath, read, staged), [repoPath, read, staged])
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  // Without its line numbers, which a fixup made before a failure can move.
  const keyOf = (target: FixupTargetInfo) => `${target.path} ${target.raw.slice(target.raw.indexOf('\n'))}`
  const picks = (targets ?? []).filter((target) => !left.has(keyOf(target)))
  const commits = new Map<string, FixupTargetInfo[]>()
  for (const target of targets ?? []) commits.set(target.sha, [...(commits.get(target.sha) ?? []), target])

  const pick = (target: FixupTargetInfo, picked: boolean) =>
    setLeft((was) => {
      const next = new Set(was)
      if (picked) next.delete(keyOf(target))
      else next.add(keyOf(target))
      return next
    })

  const run = () => {
    setRunning(true)
    setRunError(null)
    fixUp(repoPath, staged, picks)
      .then((result) => {
        onFixedUp(result)
        onClose()
      })
      .catch((err: unknown) => {
        setRunError(errorMessage(err))
        // Some may have been committed before it failed.
        reload()
        setRunning(false)
      })
  }

  return (
    <Modal
      title={staged ? 'Fix up staged hunks' : 'Fix up hunks'}
      onClose={onClose}
      className="dialog-panel fixup-panel"
    >
      <div className="dialog-body">
        <p className="dialog-note">
          Each hunk here changes lines of one unpushed commit on this branch. The hunks picked for a commit become its
          fixup, for Tidy up history to fold in.
        </p>
        {!targets && !error && <p className="dialog-note">Reading {plural(read.length, 'file')}…</p>}
        {targets?.length === 0 && <p className="dialog-message">No hunk belongs to just one of them.</p>}
        <div className="fixup-commits">
          {[...commits].map(([sha, hunks]) => (
            <section key={sha} aria-label={`${shortSha(sha)} ${hunks[0].subject}`}>
              <h3 className="fixup-commit">
                <span className="fixup-commit-sha">{shortSha(sha)}</span> {hunks[0].subject}
              </h3>
              {hunks.map((hunk) => (
                <Checkbox
                  key={`${hunk.path} ${hunk.id}`}
                  checked={!left.has(keyOf(hunk))}
                  onChange={(picked) => pick(hunk, picked)}
                  label={
                    <span className="fixup-hunk">
                      <PathText path={hunk.path} />
                      <span>:{hunk.line}</span>
                      <span className="fixup-hunk-added">+{hunk.added}</span>
                      <span className="fixup-hunk-removed">-{hunk.removed}</span>
                    </span>
                  }
                />
              ))}
            </section>
          ))}
        </div>
        {paths.length > read.length && (
          <p className="dialog-note">
            Only the first {MOST_FILES} of {paths.length} files are read.
          </p>
        )}
        <DialogError>{error ?? runError}</DialogError>
        <div className="dialog-actions">
          <button type="button" className="dialog-button" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="dialog-button dialog-button-primary"
            disabled={picks.length === 0 || running}
            onClick={run}
          >
            {running ? 'Committing…' : picks.length ? `Fix up ${plural(picks.length, 'hunk')}` : 'Fix up'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default FixupDialog

import { RemoteService, type PushPreviewInfo } from '@current-client-bindings/app'
import type { PushCommit, PushPreview } from '@current-client-bindings/core/git'
import type { CommitSecret } from '@current-client-bindings/core/risk'
import DialogActions from '../../components/chrome/DialogActions'
import Modal from '../../components/chrome/Modal'
import PathText from '../../components/git/PathText'
import { formatSize } from '../../lib/fileSize'
import { relativeTime } from '../../lib/relativeTime'
import type { Dialogs } from '../../lib/useDialogs'
import './PushPreviewDialog.scss'

export type PushKind = 'push' | 'set-upstream' | 'force' | 'tags'

export interface PushPreviewLinks {
  // Each opens its view in place of pushing.
  onOpenHooks?: () => void
  onOpenCommit?: (sha: string) => void
  onTidyUp?: () => void
}

export interface PushPreviewOptions extends PushPreviewLinks {
  title: string
  confirmLabel: string
  destructive?: boolean
  // Shown above what the preview found, such as the host's branch protection.
  notice?: string
}

// Reads what the push would send and asks with it, or goes ahead at once when
// Settings shows the preview only when something stands out and nothing does.
// It answers with the preview pushed over, or null for no push. A preview that
// can't be read rejects, as the push would fail.
export async function confirmPush(
  show: Dialogs['show'],
  repoPath: string,
  kind: PushKind,
  remote: string,
  branch: string,
  options: PushPreviewOptions,
): Promise<PushPreview | null> {
  const info = await RemoteService.PreviewPush(repoPath, kind, remote, branch)
  if (!info.show && !options.notice) return info.preview
  const push = await show<boolean>((settle) => <PushPreviewDialog info={info} {...options} onSettle={settle} />)
  return push ? info.preview : null
}

function commitRow(c: PushCommit, marks: string[] = []) {
  return (
    <li key={c.sha} className="push-preview-commit">
      <span className="push-preview-sha">{c.sha.slice(0, 7)}</span>
      <span className="push-preview-subject" title={c.subject}>
        {c.subject}
      </span>
      {marks.map((m) => (
        <span key={m} className="push-preview-kind">
          {m}
        </span>
      ))}
      <span className="push-preview-email" title={c.authorName}>
        {c.authorEmail}
      </span>
    </li>
  )
}

function more(shown: number, total: number) {
  return total > shown ? <li className="push-preview-more">{total - shown} more</li> : null
}

function PushPreviewDialog({
  info,
  title,
  confirmLabel,
  destructive = false,
  notice,
  onOpenHooks,
  onOpenCommit,
  onTidyUp,
  onSettle,
}: PushPreviewOptions & { info: PushPreviewInfo; onSettle: (push: boolean) => void }) {
  const p = info.preview
  const leaveFor = (open: () => void) => () => {
    onSettle(false)
    open()
  }
  const secretRow = (s: CommitSecret) => (
    <li key={`${s.commit}-${s.path}-${s.line}-${s.message}`} className="push-preview-commit">
      {onOpenCommit ? (
        <button
          type="button"
          className="push-preview-sha push-preview-sha-link"
          title="Open the commit"
          onClick={leaveFor(() => onOpenCommit(s.commit))}
        >
          {s.commit.slice(0, 7)}
        </button>
      ) : (
        <span className="push-preview-sha">{s.commit.slice(0, 7)}</span>
      )}
      <PathText path={s.line ? `${s.path}:${s.line}` : s.path} />
      <span className="push-preview-email" title={s.message}>
        {s.message}
      </span>
    </li>
  )
  const callouts = [notice, ...p.callouts].filter(Boolean)
  const destination = p.remoteBranch ? `${p.remote}/${p.remoteBranch}` : p.remote
  return (
    <Modal title={title} onClose={() => onSettle(false)} className="dialog-panel push-preview">
      <div className="dialog-body">
        <div className="push-preview-destination">
          <p className="dialog-message">
            {p.branch && <span className="dialog-result">{p.branch}</span>}
            {p.branch && ' to '}
            <span className="dialog-result">{destination}</span>
            {p.newBranch && <span className="push-preview-kind">New branch</span>}
            {p.force && <span className="push-preview-kind push-preview-kind-force">Force</span>}
          </p>
          {p.address && <p className="push-preview-address">{p.address}</p>}
        </div>
        {callouts.length > 0 && (
          <ul className="push-preview-callouts" aria-label="Worth a second look">
            {callouts.map((c) => (
              <li key={c}>{c}</li>
            ))}
          </ul>
        )}
        {info.secrets.count > 0 && (
          <section className="push-preview-section" aria-label="Secrets">
            <h3 className="push-preview-heading">Secrets · {info.secrets.count}</h3>
            <ul className="push-preview-list">
              {info.secrets.found.map(secretRow)}
              {more(info.secrets.found.length, info.secrets.count)}
            </ul>
            <p className="push-preview-note">
              In what this push publishes, even where a later commit removed it.
              {onTidyUp && ' Tidy up history takes it out first.'}
            </p>
            {onTidyUp && (
              <button type="button" className="push-preview-link" onClick={leaveFor(onTidyUp)}>
                Tidy up history
              </button>
            )}
          </section>
        )}
        {info.pushedSecrets.count > 0 && (
          <section className="push-preview-section" aria-label="Secrets already pushed">
            <h3 className="push-preview-heading">Already on the remote · {info.pushedSecrets.count}</h3>
            <ul className="push-preview-list">
              {info.pushedSecrets.found.map(secretRow)}
              {more(info.pushedSecrets.found.length, info.pushedSecrets.count)}
            </ul>
            <p className="push-preview-note">
              These were published already. Rewriting history doesn't take them back: rotate each one.
            </p>
          </section>
        )}
        {(info.secrets.commitsNotRead || info.pushedSecrets.commitsNotRead) && (
          <p className="push-preview-more">Secrets aren't looked for in more than 500 commits.</p>
        )}
        <section className="push-preview-section" aria-label="Commits">
          <h3 className="push-preview-heading">Commits · {p.commitCount}</h3>
          {p.commitCount === 0 ? (
            <p className="push-preview-empty">No commits to send.</p>
          ) : (
            <ul className="push-preview-list">
              {p.commits.map((c) => commitRow(c))}
              {more(p.commits.length, p.commitCount)}
            </ul>
          )}
        </section>
        {p.droppedCount > 0 && (
          <section className="push-preview-section" aria-label="Leaves the remote">
            <h3 className="push-preview-heading">
              Leaves {destination} · {p.droppedCount}
            </h3>
            <ul className="push-preview-list">
              {p.dropped.map((d) =>
                commitRow(d.commit, [d.replaced ? 'Replaced' : 'No match', ...(d.others ? ['Other author'] : [])]),
              )}
              {more(p.dropped.length, p.droppedCount)}
            </ul>
            {p.dropped.some((d) => d.replaced) && (
              <p className="push-preview-note">
                Replaced is the same change as a commit this branch has, as after a rebase.
              </p>
            )}
          </section>
        )}
        {p.partial && <p className="push-preview-more">Files and sizes aren't read for more than 2,000 commits.</p>}
        {p.fileCount > 0 && (
          <section className="push-preview-section" aria-label="Files">
            <h3 className="push-preview-heading">Files · {p.fileCount}</h3>
            <ul className="push-preview-list">
              {p.files.map((f) => (
                <li key={f}>
                  <PathText path={f} />
                </li>
              ))}
              {more(p.files.length, p.fileCount)}
            </ul>
          </section>
        )}
        {p.largest.length > 0 && (
          <section className="push-preview-section" aria-label="Largest files">
            <h3 className="push-preview-heading">Largest files</h3>
            <ul className="push-preview-list">
              {p.largest.map((o) => (
                <li key={`${o.path}-${o.size}`} className="push-preview-object">
                  <PathText path={o.path} />
                  <span className="push-preview-size">{formatSize(o.size)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {p.tags.length > 0 && (
          <section className="push-preview-section" aria-label="Tags">
            <h3 className="push-preview-heading">Tags · {p.tags.length}</h3>
            <p className="push-preview-tags">{p.tags.join(' ')}</p>
            <p className="push-preview-more">
              {p.followTags
                ? 'Annotated tags on these commits. With push.followTags, annotated tags the remote lacks on commits it already has go too.'
                : "Only tags the remote doesn't have yet are sent."}
            </p>
          </section>
        )}
        {p.prePush.length > 0 && (
          <section className="push-preview-section" aria-label="Runs first">
            <h3 className="push-preview-heading">Runs first · {p.prePush.length}</h3>
            <ul className="push-preview-list">
              {p.prePush.map((h) => (
                <li key={`${h.name}-${h.path}`} className="push-preview-object">
                  <span className="push-preview-hook">{h.name}</span>
                  {h.command ? <span className="push-preview-command">{h.command}</span> : <PathText path={h.path} />}
                  {h.manager && <span className="push-preview-size">{h.manager}</span>}
                </li>
              ))}
            </ul>
            {onOpenHooks && (
              <button type="button" className="push-preview-link" onClick={leaveFor(onOpenHooks)}>
                Open Hooks
              </button>
            )}
          </section>
        )}
        <p className="push-preview-note">
          As of the last fetch
          {p.force && p.trackedAt
            ? `; ${destination} last changed here ${relativeTime(new Date(p.trackedAt))}`
            : ''}. {p.force && 'The force-push is refused if the remote branch is no longer where this shows it. '}
          Nothing was contacted to read this.
        </p>
        <DialogActions onCancel={() => onSettle(false)} onConfirm={() => onSettle(true)} destructive={destructive}>
          {confirmLabel}
        </DialogActions>
      </div>
    </Modal>
  )
}

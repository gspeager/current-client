import { TriangleAlert } from 'lucide-react'
import { RemoteService, type PushPreviewInfo } from '@current-client-bindings/app'
import type { PushPreview } from '@current-client-bindings/core/git'
import type { CommitSecret } from '@current-client-bindings/core/risk'
import DialogActions from '../../components/chrome/DialogActions'
import Modal from '../../components/chrome/Modal'
import PathText from '../../components/git/PathText'
import PushGraph from './PushGraph'
import { formatSize } from '../../lib/fileSize'
import { LaneSlotsContext, LaneThemeContext, type LaneThemeName } from '../../lib/laneColor'
import { plural } from '../../lib/plural'
import { relativeTime } from '../../lib/relativeTime'
import type { Dialogs } from '../../lib/useDialogs'
import './PushPreviewDialog.scss'

export type PushKind = 'push' | 'set-upstream' | 'force' | 'tags'

export interface PushPreviewLinks {
  // Each opens its view in place of pushing.
  onOpenHooks?: () => void
  onOpenCommit?: (sha: string) => void
  onTidyUp?: () => void
  // The dialog renders above the app's lane color providers.
  lanes?: () => { theme: LaneThemeName; slots: Map<string, number> }
}

export interface PushPreviewOptions extends PushPreviewLinks {
  title: string
  // Without one, the button counts the commits.
  confirmLabel?: string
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
  const lanes = options.lanes?.()
  const push = await show<boolean>((settle) => (
    <LaneThemeContext.Provider value={lanes?.theme ?? 'default'}>
      <LaneSlotsContext.Provider value={lanes?.slots}>
        <PushPreviewDialog info={info} {...options} onSettle={settle} />
      </LaneSlotsContext.Provider>
    </LaneThemeContext.Provider>
  ))
  return push ? info.preview : null
}

function more(shown: number, total: number) {
  return total > shown ? <li className="push-preview-more">{total - shown} more</li> : null
}

// Each file's size, for the few biggest that were measured.
function sizesOf(p: PushPreview) {
  const sizes = new Map<string, number>()
  for (const o of p.largest) sizes.set(o.path, Math.max(o.size, sizes.get(o.path) ?? 0))
  return sizes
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
  const sizes = sizesOf(p)
  const files = [...p.files].sort((a, b) => (sizes.get(b) ?? 0) - (sizes.get(a) ?? 0))
  // A list cut short may leave out the biggest, which then get a list of their own.
  const largestApart = p.largest.some((o) => !p.files.includes(o.path))
  const destination = p.remoteBranch ? `${p.remote}/${p.remoteBranch}` : p.remote
  return (
    <Modal title={title} onClose={() => onSettle(false)} className="dialog-panel push-preview">
      <div className="dialog-body">
        <div className="push-preview-destination">
          <p className="dialog-message">
            {p.branch && <span className="dialog-result">{p.branch}</span>}
            {p.branch && ' to '}
            <span className="dialog-result">{destination}</span>
            {p.defaultBranch && <span className="push-preview-kind">Default branch</span>}
            {p.newBranch && <span className="push-preview-kind">New branch</span>}
            {p.force && <span className="push-preview-kind push-preview-kind-force">Force</span>}
          </p>
          {p.address && <p className="push-preview-address">{p.address}</p>}
        </div>
        {callouts.length > 0 && (
          <ul className="push-preview-callouts" aria-label="Worth a second look">
            {callouts.map((c) => (
              <li key={c}>
                <TriangleAlert size={14} strokeWidth={1.75} aria-hidden="true" />
                {c}
              </li>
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
          <h3 className="push-preview-heading">
            Commits · {p.commitCount}
            {p.droppedCount > 0 && ` · Leaves ${destination} · ${p.droppedCount}`}
          </h3>
          {p.commitCount === 0 && p.droppedCount === 0 ? (
            <p className="push-preview-empty">No commits to send.</p>
          ) : (
            <PushGraph
              preview={p}
              graph={info.graph}
              secretCommits={new Set(info.secrets.found.map((s) => s.commit))}
              destination={destination}
            />
          )}
          {p.dropped.length < p.droppedCount && (
            <p className="push-preview-more">
              {p.droppedCount - p.dropped.length} more leave {destination}
            </p>
          )}
          {p.dropped.some((d) => d.replaced) && (
            <p className="push-preview-note">
              Replaced is the same change as a commit this branch has, as after a rebase.
            </p>
          )}
        </section>
        {p.partial && <p className="push-preview-more">Files and sizes aren't read for more than 2,000 commits.</p>}
        {p.fileCount > 0 && (
          <section className="push-preview-section" aria-label="Files">
            <h3 className="push-preview-heading">Files · {p.fileCount}</h3>
            <ul className="push-preview-list">
              {files.map((f) => (
                <li key={f} className="push-preview-object">
                  <PathText path={f} />
                  {!largestApart && sizes.has(f) && (
                    <span className="push-preview-size">{formatSize(sizes.get(f)!)}</span>
                  )}
                </li>
              ))}
              {more(p.files.length, p.fileCount)}
            </ul>
          </section>
        )}
        {largestApart && (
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
          {confirmLabel ??
            (p.commitCount > 0
              ? `Push ${plural(p.commitCount, 'commit')}${p.defaultBranch ? ` to ${p.remoteBranch}` : ''}`
              : 'Push')}
        </DialogActions>
      </div>
    </Modal>
  )
}

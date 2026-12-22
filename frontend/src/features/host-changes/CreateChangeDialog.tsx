import { useState, type FormEvent } from 'react'
import { CodeownersService, HostService, RemoteService, type ChangeDraft } from '@current-client-bindings/app'
import Modal from '../../components/chrome/Modal'
import Switch from '../../components/forms/Switch'
import type { AllowPush } from '../../lib/keepLocal'
import { withSignIn } from '../../lib/signIn'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import DescriptionNotes from '../read-through/DescriptionNotes'
import DialogError from '../../components/chrome/DialogError'
import { useAction } from '../../lib/useAction'
import DialogActions from '../../components/chrome/DialogActions'
import '../../components/chrome/dialog.scss'
import { readingText, useReadingProgress } from '../../lib/useReadingProgress'
import './CreateChangeDialog.scss'

interface CreateChangeDialogProps {
  repoPath: string
  branch: string
  // The host's word, for the title before the draft arrives.
  kind: string
  // Takes off a mark that keeps the branch local, once the form is sent.
  allowPush: AllowPush
  onCreated: (number: number) => void
  onClose: () => void
}

// A dialog whose draft could not be read from the host shows only why.
export function DraftErrorModal({ title, error, onClose }: { title: string; error: string; onClose: () => void }) {
  return (
    <Modal title={title} onClose={onClose} className="dialog-panel">
      <div className="dialog-body">
        <DialogError>{error}</DialogError>
      </div>
    </Modal>
  )
}

// Prefilled from the branch's commits and the repository's template; a token
// without write scope gets the message naming the scope.
function CreateChangeDialog({ repoPath, branch, kind, allowPush, onCreated, onClose }: CreateChangeDialogProps) {
  const { data: draft, error: draftError } = useAsyncData(
    () => HostService.ChangeDraft(repoPath, branch),
    [repoPath, branch],
  )
  if (draftError) return <DraftErrorModal title={`Create ${kind}`} error={draftError} onClose={onClose} />
  if (!draft) return null
  return (
    <CreateChangeForm repoPath={repoPath} draft={draft} allowPush={allowPush} onCreated={onCreated} onClose={onClose} />
  )
}

interface CreateChangeFormProps {
  repoPath: string
  draft: ChangeDraft
  allowPush: AllowPush
  onCreated: (number: number) => void
  onClose: () => void
}

function CreateChangeForm({ repoPath, draft, allowPush, onCreated, onClose }: CreateChangeFormProps) {
  const { signIn } = useDialogs()
  const [title, setTitle] = useState(draft.title)
  const [target, setTarget] = useState(draft.target)
  const [description, setDescription] = useState(draft.description)
  const [isDraft, setIsDraft] = useState(false)
  const { run, running, error } = useAction()
  const kind = draft.kind
  const needsPush = !draft.hasUpstream
  // CODEOWNERS owners of what the branch changes against the target; local only.
  const { data: reviewers } = useAsyncData(
    () => CodeownersService.SuggestedReviewers(repoPath, draft.branch, target.trim()).catch(() => []),
    [repoPath, draft.branch, target],
    { keepData: true },
  )
  const canSubmit = title.trim() !== '' && target.trim() !== '' && !running
  const reading = useReadingProgress(repoPath, { ref: `refs/heads/${draft.branch}` }, null)

  // A branch without an upstream is pushed first, with Git's own sign-in prompt if the remote asks.
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    void run(() =>
      withSignIn(async (auth) => {
        const create = () =>
          HostService.CreateChange(repoPath, draft.branch, {
            target: target.trim(),
            title: title.trim(),
            description,
            draft: isDraft,
          })
        if (!needsPush) return allowPush(create)
        await allowPush(() => RemoteService.PushSetUpstream(repoPath, draft.remote, draft.branch, auth))
        return create()
      }, signIn).then((change) => onCreated(change.number)),
    )
  }

  return (
    <Modal title={`Create ${kind}`} onClose={onClose} className="dialog-panel create-change-panel">
      <form className="dialog-body" onSubmit={submit}>
        <p className="dialog-message">
          From <span className="dialog-result">{draft.branch}</span>
          {needsPush ? ', pushed first' : ''}
        </p>
        {reading?.committed && (
          <p className="dialog-message" title={`In Read through, against ${reading.target}`}>
            Read through <span className="dialog-result">{readingText(reading)}</span>
          </p>
        )}
        <label className="dialog-field">
          <span className="dialog-message">Title</span>
          <input className="dialog-input" value={title} onChange={(e) => setTitle(e.target.value)} autoFocus />
        </label>
        <label className="dialog-field">
          <span className="dialog-message">Target branch</span>
          <input
            className="dialog-input create-change-target"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            spellCheck={false}
          />
        </label>
        {reviewers && reviewers.length > 0 && (
          <p className="dialog-message create-change-reviewers">
            Suggested reviewers <span className="dialog-result">{reviewers.join(' ')}</span>
            <span className="create-change-reviewers-hint">Code owners of the changed files</span>
          </p>
        )}
        <label className="dialog-field">
          <span className="dialog-message">Description</span>
          <textarea
            className="dialog-input create-change-description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            rows={10}
          />
        </label>
        <DescriptionNotes
          repoPath={repoPath}
          branch={draft.branch}
          onAdd={(text) => setDescription((prev) => [prev.trimEnd(), text].filter(Boolean).join('\n\n'))}
        />
        <Switch checked={isDraft} onChange={setIsDraft} label="Draft" />
        <DialogError>{error}</DialogError>
        <DialogActions onCancel={onClose} disabled={!canSubmit}>
          {running ? 'Creating…' : needsPush ? `Push and create ${kind}` : `Create ${kind}`}
        </DialogActions>
      </form>
    </Modal>
  )
}

export default CreateChangeDialog

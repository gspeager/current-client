import { useState } from 'react'
import { ConflictService, type ProposedConflictInfo, type ProposedFileInfo } from '@current-client-bindings/app'
import DialogError from '../../components/chrome/DialogError'
import Modal from '../../components/chrome/Modal'
import Checkbox from '../../components/forms/Checkbox'
import PathText from '../../components/git/PathText'
import { errorMessage } from '../../lib/errors'
import { plural } from '../../lib/plural'
import { toggled } from '../../lib/sets'
import { useAsyncData } from '../../lib/useAsyncData'
import '../../components/chrome/dialog.scss'
import { unsavedDraft } from './drafts'
import Lines from './Lines'
import './ProposalsDialog.scss'

// Tabs and spaces at the ends of lines, where nothing else differs.
const spacesShown = (text: string) =>
  text.replace(/^[ \t]+|[ \t]+$/gm, (run) => run.replace(/ /g, '·').replace(/\t/g, '→\t'))
const withoutSpaces = (text: string) => text.replace(/\s/g, '')

// Of conflicts that are the same, the one left out may now be an earlier one, since those
// before it can be settled.
function leftWhereverTheyAre(left: ReadonlySet<string>): ReadonlySet<string> {
  return new Set(
    [...left].flatMap((key) => {
      const at = key.lastIndexOf('\0') + 1
      return Array.from({ length: Number(key.slice(at)) + 1 }, (_, i) => key.slice(0, at) + i)
    }),
  )
}

interface ProposalsDialogProps {
  repoPath: string
  paths: string[]
  onAccepted: () => void
  onClose: () => void
}

function ProposalsDialog({ repoPath, paths, onAccepted, onClose }: ProposalsDialogProps) {
  // As they are when it opens, so what's shown is what's accepted.
  const [asked] = useState(paths)
  const { data, error, reload } = useAsyncData(() => ConflictService.GetProposals(repoPath, asked), [repoPath, asked])
  const { data: sides } = useAsyncData(() => ConflictService.GetConflictSides(repoPath), [repoPath])
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set())
  const [running, setRunning] = useState(false)
  const [runError, setRunError] = useState<string | null>(null)
  const [ours, theirs] = [sides?.ours ?? 'ours', sides?.theirs ?? 'theirs']

  // Accepting writes the file, which what was chosen in Resolve is no longer for.
  const drafted = (data?.files ?? []).filter((file) => unsavedDraft(repoPath, file.path))
  const files = (data?.files ?? []).filter((file) => !drafted.includes(file))
  // By what's in it, since its place changes once another in the file is settled. Of
  // those that are the same, by which one it is.
  const keyOf = ({ path, proposals }: ProposedFileInfo, p: ProposedConflictInfo) => {
    const same = proposals.filter((other) => other.ours === p.ours && other.theirs === p.theirs)
    return [path, p.ours, p.theirs, same.indexOf(p)].join('\0')
  }
  const picks = files
    .map((file) => ({
      path: file.path,
      version: file.version,
      parts: file.proposals.filter((p) => !left.has(keyOf(file, p))).map((p) => p.part),
    }))
    .filter((file) => file.parts.length > 0)
  const picked = picks.reduce((sum, file) => sum + file.parts.length, 0)

  const shown = ({ ours, theirs }: ProposedConflictInfo, text: string) =>
    withoutSpaces(ours) === withoutSpaces(theirs) ? spacesShown(text) : text

  const accept = () => {
    setRunning(true)
    setRunError(null)
    ConflictService.AcceptProposals(repoPath, picks)
      .then(onClose)
      .catch((err: unknown) => {
        setRunError(errorMessage(err))
        setLeft(leftWhereverTheyAre)
        reload()
        setRunning(false)
      })
      .finally(onAccepted)
  }

  return (
    <Modal title="Conflicts that need no decision" onClose={onClose} className="dialog-panel proposals-panel">
      <div className="dialog-body">
        <p className="dialog-note">
          Fixed rules found these. Accepting keeps {ours}’s lines for each, and marks a file resolved once it has no
          conflicts left. It can be undone.
        </p>
        {!data && !error && <p className="dialog-note">Reading {plural(asked.length, 'file')}…</p>}
        {data?.files.length === 0 && (
          <p className="dialog-message">None of the conflicts left can be settled by a rule.</p>
        )}
        <div className="proposals-files">
          {files.map((file) => (
            <section key={file.path} aria-label={file.path}>
              <h3 className="proposals-file">
                <PathText path={file.path} />
              </h3>
              {file.proposals.map((p) => (
                <div key={p.part} className="proposals-item">
                  <Checkbox
                    checked={!left.has(keyOf(file, p))}
                    onChange={() => setLeft((was) => toggled(was, keyOf(file, p)))}
                    label={`Conflict ${p.number} of ${file.conflicts}: ${p.reason}`}
                  />
                  <div className="proposals-sides">
                    <div role="group" aria-label={ours} tabIndex={0}>
                      <span className="proposals-side">{ours}, kept</span>
                      <Lines text={shown(p, p.ours)} />
                    </div>
                    <div role="group" aria-label={theirs} tabIndex={0}>
                      <span className="proposals-side">{theirs}</span>
                      <Lines text={shown(p, p.theirs)} />
                    </div>
                  </div>
                </div>
              ))}
            </section>
          ))}
        </div>
        {drafted.length > 0 && (
          <p className="dialog-note">
            Left out, because choices made in {drafted.length === 1 ? 'it aren’t' : 'them aren’t'} saved yet:{' '}
            {drafted.map((file) => file.path).join(', ')}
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
            disabled={picked === 0 || running}
            onClick={accept}
          >
            {running ? 'Accepting…' : picked > 0 ? `Accept ${picked}` : 'Accept'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

export default ProposalsDialog

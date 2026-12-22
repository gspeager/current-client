import { useRef } from 'react'
import { ConflictService } from '@current-client-bindings/app'
import { useAction } from '../../lib/useAction'
import { plural } from '../../lib/plural'
import { useAsyncData } from '../../lib/useAsyncData'
import { useDialogs } from '../../lib/useDialogs'
import { useStableValue } from '../../lib/useStableValue'
import { setConflictDraft, unsavedDraft } from './drafts'
import './ProposalsStrip.scss'

interface ProposalsStripProps {
  repoPath: string
  paths: string[]
  refreshKey: unknown
  onReview?: (paths: string[]) => void
  onUndone: () => void
}

// Says how many conflicts need no decision, and offers to take back the ones accepted.
function ProposalsStrip({ repoPath, paths, refreshKey, onReview, onUndone }: ProposalsStripProps) {
  const { confirm } = useDialogs()
  const conflicted = useStableValue(paths)
  // Also once none are left, for Undo.
  const { data: proposals } = useAsyncData(
    () => ConflictService.GetProposals(repoPath, conflicted),
    [repoPath, conflicted],
    { refreshKey, keepData: true, cancelSuperseded: true },
  )
  const { run, running, error } = useAction()
  const strip = useRef<HTMLDivElement>(null)
  const proposed = (proposals?.files ?? []).reduce((sum, file) => sum + file.proposals.length, 0)
  const undoable = proposals?.undoable ?? 0
  if (!proposals || (proposed === 0 && undoable === 0 && !error)) return null

  const undo = async () => {
    const drafted = proposals.undoablePaths.filter((path) => unsavedDraft(repoPath, path))
    if (drafted.length > 0) {
      const confirmed = await confirm({
        title: 'Undo',
        message: `What was chosen and typed for ${drafted.join(', ')} isn’t saved, and is discarded.`,
        confirmLabel: 'Undo',
        destructive: true,
      })
      if (!confirmed) return
    }
    // The button goes away with what it undoes.
    strip.current?.focus()
    await run(async () => {
      const left = await ConflictService.UndoAccepted(repoPath, proposals.undoId).finally(onUndone)
      drafted.filter((path) => !left?.includes(path)).forEach((path) => setConflictDraft(repoPath, path, null))
      if (left?.length) {
        await confirm({
          title: 'Undo',
          message: `Left as they are, because they changed since: ${left.join(', ')}`,
          confirmLabel: 'Close',
          noCancel: true,
        })
      }
    })
  }

  return (
    <div className="proposals-strip" ref={strip} tabIndex={-1}>
      {proposed > 0 && (
        <div className="proposals-strip-row">
          <span>
            {proposed} of {plural(proposals.conflicts, 'conflict')} {proposed === 1 ? 'needs' : 'need'} no decision
          </span>
          <button type="button" onClick={() => onReview?.(conflicted)}>
            Review…
          </button>
        </div>
      )}
      {undoable > 0 && (
        <div className="proposals-strip-row">
          <span>{plural(undoable, 'conflict')} settled</span>
          <button type="button" disabled={running} onClick={() => void undo()}>
            Undo
          </button>
        </div>
      )}
      {error && (
        <p className="proposals-strip-error" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export default ProposalsStrip

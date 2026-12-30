import { TriangleAlert } from 'lucide-react'
import { ConflictService, type ConflictStateInfo } from '@current-client-bindings/app'
import { operationNoun } from '../../lib/conflictWords'
import { baseName } from '../../lib/paths'
import { plural } from '../../lib/plural'
import { useDialogs } from '../../lib/useDialogs'
import { useAction } from '../../lib/useAction'
import './ConflictBanner.scss'

interface ConflictBannerProps {
  repoPath: string
  state: ConflictStateInfo
  onResolved: () => void
  onOpenFile: (path: string) => void
}

// "Merging feature into main".
function Sentence({ state }: { state: ConflictStateInfo }) {
  const ours = <code>{state.ours || 'HEAD'}</code>
  const theirs = <code>{state.theirs}</code>
  switch (state.operation) {
    case 'merge':
      return (
        <>
          Merging {theirs} into {ours}
        </>
      )
    case 'rebase':
      return (
        <>
          Rebasing {theirs} onto {ours}
        </>
      )
    case 'cherry-pick':
      return (
        <>
          Cherry-picking {theirs} onto {ours}
        </>
      )
    case 'revert':
      return <>Reverting on {ours}</>
    case 'am':
      return <>Applying a patch on {ours}</>
    default:
      return `${state.operation} in progress`
  }
}

// Status and the way out; the operation is continued from the commit composer.
function ConflictBanner({ repoPath, state, onResolved, onOpenFile }: ConflictBannerProps) {
  const { confirm } = useDialogs()
  const { run, running: busy, error } = useAction()

  const noun = operationNoun(state.operation)
  const remaining = state.conflictedPaths.length

  const abort = async () => {
    const confirmed = await confirm({
      title: `Abort ${noun}`,
      message: `Abort the ${noun} and return to the state before it started?`,
      confirmLabel: 'Abort',
      destructive: true,
    })
    if (!confirmed) return
    void run(() => ConflictService.Abort(repoPath).then(onResolved))
  }

  return (
    <div className="conflict-banner" role="status">
      <TriangleAlert size={14} strokeWidth={1.75} className="conflict-banner-icon" />
      <span className="conflict-banner-text">
        <span className="conflict-banner-status">
          <Sentence state={state} />
          {remaining > 0 ? ` · ${plural(remaining, 'file')} still conflicted` : ' · all conflicts resolved'}
        </span>
        {state.conflictedPaths.map((path) => (
          <button
            key={path}
            type="button"
            className="conflict-banner-file"
            onClick={() => onOpenFile(path)}
            title={path}
          >
            {baseName(path)}
          </button>
        ))}
        <span className="conflict-banner-pointer">
          {remaining > 0
            ? `Resolve each file, then continue the ${noun} from the commit message.`
            : `Continue the ${noun} from the commit message.`}
        </span>
      </span>
      <button type="button" className="conflict-banner-abort" onClick={abort} disabled={busy}>
        Abort
      </button>
      {error && <span className="conflict-banner-error">{error}</span>}
    </div>
  )
}

export default ConflictBanner

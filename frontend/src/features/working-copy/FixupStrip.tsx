import { TidyService } from '@current-client-bindings/app'
import { plural } from '../../lib/plural'
import { useAsyncData } from '../../lib/useAsyncData'
import './FixupStrip.scss'

interface FixupStripProps {
  repoPath: string
  head: string | undefined
  // Set while there are changes that could belong to an earlier commit.
  onFixUp?: () => void
  onTidyUp?: () => void
}

function FixupStrip({ repoPath, head, onFixUp, onTidyUp }: FixupStripProps) {
  const { data: plan } = useAsyncData(() => (head ? TidyService.Plan(repoPath) : null), [repoPath, head], {
    keepData: true,
  })
  const commits = plan && !plan.hasMerges ? plan.commits : []
  const waiting = onTidyUp ? commits.filter((commit) => commit.suggested).length : 0
  const fixable = onFixUp && commits.length > 0
  if (!fixable && waiting === 0) return null
  return (
    <div className="fixup-strip">
      {waiting > 0 && <span className="fixup-strip-waiting">{plural(waiting, 'fixup')} to fold in</span>}
      {fixable && (
        <button type="button" className="fixup-strip-button" onClick={onFixUp}>
          Fix up hunks…
        </button>
      )}
      {waiting > 0 && (
        <button type="button" className="fixup-strip-button" onClick={onTidyUp}>
          Tidy up history…
        </button>
      )}
    </div>
  )
}

export default FixupStrip

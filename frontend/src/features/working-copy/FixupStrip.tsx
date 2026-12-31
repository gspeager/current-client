import { plural } from '../../lib/plural'
import './FixupStrip.scss'

interface FixupStripProps {
  // Fixup commits not folded in yet; none and the strip isn't shown.
  waiting: number
  onFixUp?: () => void
  onTidyUp?: () => void
}

function FixupStrip({ waiting, onFixUp, onTidyUp }: FixupStripProps) {
  if (waiting === 0) return null
  return (
    <div className="fixup-strip">
      <span className="fixup-strip-waiting">{plural(waiting, 'fixup')} to fold in</span>
      {onFixUp && (
        <button type="button" className="fixup-strip-button" onClick={onFixUp}>
          Fix up hunks…
        </button>
      )}
      <button type="button" className="fixup-strip-button" onClick={onTidyUp}>
        Tidy up history…
      </button>
    </div>
  )
}

export default FixupStrip

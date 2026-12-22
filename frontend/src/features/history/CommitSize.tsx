import type { CommitSizeInfo } from '@current-client-bindings/app'
import { plural } from '../../lib/plural'
import './CommitSize.scss'

// Lines changed at which the bar gets a step longer.
const STEPS = [10, 50, 250, 1000]

function CommitSize({ size: { added, removed, files } }: { size: CommitSizeInfo }) {
  const lines = added + removed
  const changed = lines > 0 ? `+${added.toLocaleString()} -${removed.toLocaleString()}` : 'No lines changed'
  const label = `${changed} in ${plural(files, 'file')}`
  return (
    <span
      className="commit-size"
      role="img"
      aria-label={label}
      title={label}
      style={{ width: lines > 0 ? `${(1 + STEPS.filter((step) => lines >= step).length) * 20}%` : undefined }}
    >
      {added > 0 && <span className="commit-size-added" style={{ flexGrow: added }} />}
      {removed > 0 && <span className="commit-size-removed" style={{ flexGrow: removed }} />}
    </span>
  )
}

export default CommitSize

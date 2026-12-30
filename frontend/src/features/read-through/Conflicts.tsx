import type { ReadThroughConflicts } from '@current-client-bindings/app'
import PathText from '../../components/git/PathText'
import { plural } from '../../lib/plural'
import OverviewSection from './OverviewSection'

interface ConflictsProps {
  conflicts: ReadThroughConflicts | null
  error: string | null
  target: string
  whole?: boolean
  listed: (path: string) => boolean
  onOpen: (path: string) => void
}

// Files that would conflict if the change were merged into its target, and with
// other branches where it's checked out. Hidden where Git can't merge in memory.
function Conflicts({ conflicts, error, target, whole, listed, onOpen }: ConflictsProps) {
  if (conflicts && !conflicts.supported) return null
  const withTarget = conflicts?.target.length ?? 0
  const others = conflicts?.branches.length ?? 0
  const summary = error
    ? 'Could not check'
    : !conflicts
      ? 'Checking…'
      : [
          withTarget > 0 ? `${plural(withTarget, 'file')} with ${target}` : `Clean into ${target}`,
          others > 0 && `conflicts with ${plural(others, 'other branch', 'other branches')}`,
        ]
          .filter(Boolean)
          .join(' · ')
  return (
    <OverviewSection title="Would conflict" summary={summary} whole={whole} open={withTarget > 0 || !!error}>
      {error ? (
        <p className="changed-files-browser-error">{error}</p>
      ) : (
        conflicts &&
        withTarget + others > 0 && (
          <>
            {withTarget > 0 && <ConflictFiles name={target} files={conflicts.target} listed={listed} onOpen={onOpen} />}
            {conflicts.branches.map(({ branch, files }) => (
              <ConflictFiles key={branch} name={branch} files={files} listed={listed} onOpen={onOpen} />
            ))}
          </>
        )
      )}
    </OverviewSection>
  )
}

interface ConflictFilesProps {
  name: string
  files: string[]
  listed: (path: string) => boolean
  onOpen: (path: string) => void
}

function ConflictFiles({ name, files, listed, onOpen }: ConflictFilesProps) {
  return (
    <div>
      <h4 className="read-through-subgroup">
        With {name} <span className="changed-files-browser-count">{files.length}</span>
      </h4>
      <ul className="read-through-note-list">
        {files.map((file) => (
          <li key={file}>
            <button type="button" className="second-look-finding" disabled={!listed(file)} onClick={() => onOpen(file)}>
              <PathText path={file} className="second-look-where" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default Conflicts

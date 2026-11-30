import type { ReadThroughConflicts } from '@current-client-bindings/app'
import PathText from '../../components/git/PathText'
import OverviewHeading from './OverviewHeading'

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
  return (
    <section className="read-through-notes" aria-label="Would conflict">
      <OverviewHeading whole={whole}>Would conflict</OverviewHeading>
      {error ? (
        <p className="changed-files-browser-error">{error}</p>
      ) : !conflicts ? (
        <p className="changed-files-browser-hint">Checking…</p>
      ) : (
        <>
          {conflicts.target.length === 0 ? (
            <p className="changed-files-browser-hint">Merges into {target} cleanly.</p>
          ) : (
            <ConflictFiles name={target} files={conflicts.target} listed={listed} onOpen={onOpen} />
          )}
          {conflicts.branches.map(({ branch, files }) => (
            <ConflictFiles key={branch} name={branch} files={files} listed={listed} onOpen={onOpen} />
          ))}
        </>
      )}
    </section>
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
            <button
              type="button"
              className="second-look-finding"
              disabled={!listed(file)}
              onClick={() => onOpen(file)}
            >
              <PathText path={file} className="second-look-where" />
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

export default Conflicts

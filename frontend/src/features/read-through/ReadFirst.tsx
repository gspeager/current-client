import clsx from 'clsx'
import type { ChangeReason, ChangeStructureInfo } from '@current-client-bindings/app'
import { counted } from '../explore/structureWords'
import OverviewSection from './OverviewSection'
import './ReadFirst.scss'

interface ReadFirstProps {
  shape: ChangeStructureInfo | null
  error: string | null
  whole?: boolean
  onArea: (path: string) => void
  onFile: (path: string) => void
}

const folderName = (path: string) => (path === '' ? 'Top folder' : `${path}/`)

const SKIM: Record<string, string> = {
  lockfile: 'Lockfile',
  generated: 'Generated',
  renamed: 'Renamed, unchanged',
}

function why({ why, folder, count }: ChangeReason): string {
  if (why === 'used') return folder ? `used by ${count} of the change’s folders` : `used by ${counted(count, 'file')}`
  if (why === 'few') return `${counted(count, 'line')} in all`
  return SKIM[why] ?? why
}

// Where to start reading, what the rest of the change uses, and what to skim. The
// folders and their links are Structure's, in Compare.
function ReadFirst({ shape, error, whole, onArea, onFile }: ReadFirstProps) {
  if (error) {
    return (
      <OverviewSection title="Read first" summary="Could not read" whole={whole} open>
        <p className="changed-files-browser-error">{error}</p>
      </OverviewSection>
    )
  }
  if (!shape) return <OverviewSection title="Read first" summary="Reading what uses what…" whole={whole} open />
  if (shape.readFirst.length + shape.skim.length === 0) return null
  const open = (reason: ChangeReason) => (reason.folder ? onArea(reason.path) : onFile(reason.path))
  const first = shape.readFirst[0]
  const summary = [
    first && (first.folder ? folderName(first.path) : first.path),
    shape.readFirst.length > 1 && `and ${shape.readFirst.length - 1} more`,
    shape.skim.length > 0 && `${shape.skim.length} to skim`,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <OverviewSection title="Read first" summary={summary} whole={whole} open>
      <Reasons label="Read first" reasons={shape.readFirst} open={open} />
      {shape.skim.length > 0 && (
        <p className="read-first-skim" aria-label="Skim">
          <span className="read-first-skim-label">Skim</span>
          {shape.skim.map((reason) => (
            <button
              key={`${reason.why}:${reason.path}`}
              type="button"
              className={clsx('read-first-place', reason.path === '' && 'read-first-place-words')}
              title={why(reason)}
              onClick={() => open(reason)}
            >
              {reason.folder ? folderName(reason.path) : reason.path}
            </button>
          ))}
        </p>
      )}
    </OverviewSection>
  )
}

function Reasons({
  label,
  reasons,
  open,
}: {
  label: string
  reasons: ChangeReason[]
  open: (r: ChangeReason) => void
}) {
  if (reasons.length === 0) return null
  return (
    <ul className="read-through-note-list read-first-list" aria-label={label}>
      {reasons.map((reason) => (
        <li key={`${reason.why}:${reason.path}`}>
          <button
            type="button"
            className={clsx('read-first-place', reason.path === '' && 'read-first-place-words')}
            onClick={() => open(reason)}
          >
            {reason.folder ? folderName(reason.path) : reason.path}
          </button>
          <span className="read-first-why">{why(reason)}</span>
        </li>
      ))}
    </ul>
  )
}

export default ReadFirst

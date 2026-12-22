import { ChevronRight } from 'lucide-react'
import type { CopyItem, WorktreeCopyInfo } from '@current-client-bindings/app'
import PathText from '../../components/git/PathText'

const LEFT_OUT: Record<string, string> = {
  exposed: "Not ignored on this branch, and couldn't be removed. Delete by hand",
  stuck: "Couldn't be removed again, delete by hand",
  failed: 'Not copied',
  notIgnored: 'Not ignored on this branch, not copied',
  outside: 'Links out of the new worktree or in a circle, not copied',
  special: 'Sockets, junctions and linked Git folders, not copied',
  gone: 'No longer there, no longer ignored or holds a worktree, not copied',
  kept: 'Already there, kept',
}

const MOST_SHOWN = 200

interface NamedProps {
  label: string
  items: Pick<CopyItem, 'path' | 'detail'>[]
  count: number
}

// One path stands in the sentence; more are listed under it.
function Named({ label, items, count }: NamedProps) {
  if (count === 1) {
    const [{ path, detail }] = items
    return (
      <p className="worktrees-panel-note copy-note">
        <span>{label}:</span> <PathText path={path} /> {detail && <span>({detail})</span>}
      </p>
    )
  }
  return (
    <details className="worktrees-panel-note copy-notes">
      <summary>
        <ChevronRight size={12} strokeWidth={2} />
        {label}: {count}
      </summary>
      <ul>
        {items.slice(0, MOST_SHOWN).map((item) => (
          <li key={item.path}>
            <PathText path={item.path} />
            {item.detail && <span>{item.detail}</span>}
          </li>
        ))}
      </ul>
      {count > MOST_SHOWN && <p>{count - MOST_SHOWN} more</p>}
    </details>
  )
}

function CopyNotes({ copy }: { copy: WorktreeCopyInfo }) {
  const secrets = copy.secrets.map((path) => ({ path, detail: '' }))
  return (
    <>
      {secrets.length > 0 && (
        <>
          <Named label="Now in both worktrees" items={secrets} count={secrets.length} />
          <p className="worktrees-panel-note">Removing this worktree deletes its copy.</p>
        </>
      )}
      {Object.entries(LEFT_OUT).map(([reason, label]) => {
        const group = copy.skipped.find((s) => s.reason === reason)
        return group && <Named key={reason} label={label} items={group.items} count={group.count} />
      })}
      {copy.problem && <p className="worktrees-panel-error">{copy.problem}</p>}
    </>
  )
}

export default CopyNotes

import { useState } from 'react'
import { ChevronRight } from 'lucide-react'
import type { CopyChoice } from '@current-client-bindings/app'
import Checkbox from '../../components/forms/Checkbox'
import PathText from '../../components/git/PathText'
import './CopyFiles.scss'

const MOST_SHOWN = 200

interface CopyFilesProps {
  choices: CopyChoice[]
  onChange: (choices: CopyChoice[]) => void
}

function CopyFiles({ choices, onChange }: CopyFilesProps) {
  const chosen = choices.filter((c) => c.chosen).length
  const listed = choices.filter((c) => c.included).length
  // They come first, so all that's chosen is shown however many there are.
  const [most] = useState(() => Math.max(MOST_SHOWN, choices.filter((c) => c.chosen || c.included).length))
  const more = choices.length - most
  // Open when something is already chosen, so nothing is copied unseen.
  const [open, setOpen] = useState(chosen > 0)
  return (
    <details className="copy-files" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>
        <ChevronRight size={12} strokeWidth={2} />
        Copy ignored files
        <span className="copy-files-count">
          {chosen} of {choices.length}
        </span>
      </summary>
      <p className="copy-files-note">
        {listed > 0 && `${listed} listed in .worktreeinclude`}
        {chosen > 0 && (
          <button type="button" onClick={() => onChange(choices.map((c) => ({ ...c, chosen: false })))}>
            Clear all
          </button>
        )}
      </p>
      <ul className="copy-files-list">
        {choices.slice(0, most).map((choice, i) => (
          <li key={choice.path}>
            <Checkbox
              checked={choice.chosen}
              onChange={(on) => onChange(choices.map((c, at) => (at === i ? { ...c, chosen: on } : c)))}
              label={<PathText path={choice.path} />}
              mono
            />
          </li>
        ))}
      </ul>
      {more > 0 && <p className="copy-files-note">{more} more. List them in .worktreeinclude to copy them.</p>}
    </details>
  )
}

export default CopyFiles

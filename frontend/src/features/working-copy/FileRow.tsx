import clsx from 'clsx'
import { NoteMark } from '../notes/notes'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import { Ellipsis, Users, Undo2 } from 'lucide-react'
import { isMenuKey } from '../../components/controls/ContextMenu'
import Checkbox from '../../components/forms/Checkbox'
import DiffStat from '../../components/git/DiffStat'
import PathText from '../../components/git/PathText'
import StatusBadge from '../../components/git/StatusBadge'
import ThreadCount from '../../components/git/ThreadCount'
import './FileRow.scss'

interface FileRowProps {
  // The file's path when it can carry a note.
  notePath?: string
  status: string
  label: string
  selected: boolean
  checked: boolean
  checkLabel?: string
  onToggleChecked: () => void
  onSelect: (e: MouseEvent) => void
  onSelectMouseDown?: (e: MouseEvent) => void
  onDiscard?: () => void
  onContextMenu?: (e: MouseEvent | KeyboardEvent) => void
  style?: CSSProperties
  indent?: number
  added?: number
  removed?: number
  binary?: boolean
  // A short label for what kind of entry it is, such as "submodule".
  tag?: string
  // Unresolved review threads on the file.
  threads?: number
  // CODEOWNERS owners of the file.
  owners?: string[]
  // Marks the row for a moment, where staging or unstaging has just put it.
  landed?: boolean
}

function FileRow({
  notePath,
  status,
  label,
  selected,
  checked,
  checkLabel,
  onToggleChecked,
  onSelect,
  onSelectMouseDown,
  onDiscard,
  onContextMenu,
  style,
  indent = 0,
  added = 0,
  removed = 0,
  binary = false,
  tag,
  threads,
  owners,
  landed = false,
}: FileRowProps) {
  const rowStyle = indent > 0 ? { ...style, paddingLeft: `calc(var(--space-2) + ${indent}px)` } : style

  return (
    <div
      className={clsx('file-row', landed && 'file-row-landed', selected && 'file-row-selected')}
      onContextMenu={onContextMenu}
      style={rowStyle}
    >
      <Checkbox
        checked={checked}
        onChange={onToggleChecked}
        onClick={(e) => e.stopPropagation()}
        ariaLabel={checkLabel ?? (checked ? `Unstage ${label}` : `Stage ${label}`)}
      />
      <button
        type="button"
        className="file-row-path"
        aria-current={selected || undefined}
        onClick={onSelect}
        onMouseDown={onSelectMouseDown}
        onKeyDown={(e) => onContextMenu && isMenuKey(e) && onContextMenu(e)}
      >
        <PathText path={label} />
      </button>
      {notePath && <NoteMark kind="file" target={notePath} />}
      <span className="file-row-stats">
        {owners && owners.length > 0 && (
          <span
            className="file-row-owners"
            role="img"
            aria-label={`Owners: ${owners.join(', ')}`}
            title={`Owners: ${owners.join(', ')}`}
          >
            <Users size={12} strokeWidth={1.75} />
          </span>
        )}
        {tag && <span className="file-row-tag">{tag}</span>}
        <ThreadCount count={threads} />
        {!status.startsWith('U') && <DiffStat added={added} removed={removed} binary={binary} />}
      </span>
      <StatusBadge status={status} />
      {(onContextMenu || onDiscard) && (
        <span className="file-row-actions">
          {onContextMenu && (
            <button type="button" onClick={onContextMenu} aria-label={`More actions for ${label}`} title="More actions">
              <Ellipsis size={14} strokeWidth={1.5} />
            </button>
          )}
          {onDiscard && (
            <button
              type="button"
              className="file-row-discard"
              onClick={onDiscard}
              aria-label={`Discard ${label}`}
              title="Discard"
            >
              <Undo2 size={14} strokeWidth={1.5} />
            </button>
          )}
        </span>
      )}
    </div>
  )
}

export default FileRow

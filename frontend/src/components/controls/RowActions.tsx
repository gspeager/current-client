import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import { Ellipsis, type LucideIcon } from 'lucide-react'
import ContextMenu, { menuAnchor, type ContextMenuState } from './ContextMenu'

export interface RowAction {
  // The menu item's text and the button's tooltip.
  label: string
  // The button's accessible name, which names the row.
  ariaLabel: string
  icon: LucideIcon
  run: () => void
  destructive?: boolean
  disabled?: boolean
  // In the menu only: an action with no room on the row.
  menuOnly?: boolean
}

// A sidebar row's actions as hover buttons, from the same list its context
// menu uses, so nothing is reachable only by hovering.
export function RowActionButtons({
  actions,
  className,
  onMore,
}: {
  actions: RowAction[]
  className: string
  // Opens the row's full menu, for rows with more actions than room.
  onMore?: (e: MouseEvent) => void
}) {
  return (
    <span className={className}>
      {onMore && (
        <button type="button" onClick={onMore} aria-label="More actions" title="More actions">
          <Ellipsis size={16} strokeWidth={1.75} />
        </button>
      )}
      {actions
        .filter((a) => !a.menuOnly)
        .map(({ label, ariaLabel, icon: Icon, run, disabled }) => (
          <button
            key={label}
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              run()
            }}
            disabled={disabled}
            aria-label={ariaLabel}
            title={label}
          >
            <Icon size={16} strokeWidth={1.75} />
          </button>
        ))}
    </span>
  )
}

type MenuAction = Pick<RowAction, 'label' | 'run' | 'destructive' | 'disabled'>

export function useRowMenu(): {
  open: (actions: MenuAction[]) => (e: MouseEvent | KeyboardEvent) => void
  menu: ReactNode
} {
  const [state, setState] = useState<ContextMenuState | null>(null)
  const open = (actions: MenuAction[]) => (e: MouseEvent | KeyboardEvent) => {
    e.preventDefault()
    e.stopPropagation()
    setState({
      ...menuAnchor(e),
      items: actions.map((a) => ({ label: a.label, onClick: a.run, destructive: a.destructive, disabled: a.disabled })),
    })
  }
  return { open, menu: state && <ContextMenu state={state} onClose={() => setState(null)} /> }
}

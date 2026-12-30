import clsx from 'clsx'
import type { LucideIcon } from 'lucide-react'
import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import './ContextMenu.scss'

export interface ContextMenuItem {
  label: string
  onClick: () => void
  icon?: LucideIcon
  destructive?: boolean
  disabled?: boolean
  // Starts a new group, with a line above it.
  separatorBefore?: boolean
}

export interface ContextMenuState {
  x: number
  y: number
  items: ContextMenuItem[]
  // What the items act on, shown above them.
  title?: string
  // The row or control it was opened from, outlined while it is open.
  target?: Element | null
  // With 'end', x is the menu's right edge, for a menu under a control's
  // right-hand chevron.
  align?: 'start' | 'end'
}

// Shift+F10 and the context-menu key open a row's menu from the keyboard.
export function isMenuKey(e: KeyboardEvent): boolean {
  return e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')
}

// A focusable row's keys: the menu key opens its menu; Enter or Space activates
// it, unless they were pressed on a control inside the row.
export function rowKeyDown(activate: () => void, menu: (e: KeyboardEvent) => void) {
  return (e: KeyboardEvent) => {
    if (isMenuKey(e)) {
      menu(e)
      return
    }
    if (e.target !== e.currentTarget) return
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      activate()
    }
  }
}

// Where a menu opens: at the pointer, or under the element when a key or a
// keyboard-pressed button opened it, which leaves no pointer position.
export function menuAnchor(e: MouseEvent | KeyboardEvent): Pick<ContextMenuState, 'x' | 'y' | 'target'> {
  const target = e.currentTarget.closest('li, [role="row"], [role="option"]')
  if ('clientX' in e && (e.clientX !== 0 || e.clientY !== 0)) return { x: e.clientX, y: e.clientY, target }
  const rect = e.currentTarget.getBoundingClientRect()
  return { x: rect.left, y: rect.bottom, target }
}

interface ContextMenuProps {
  state: ContextMenuState
  onClose: () => void
}

// Clamped to the viewport once its rendered size is known. It takes focus,
// moves with the arrow keys, and gives focus back to what opened it.
function ContextMenu({ state, onClose }: ContextMenuProps) {
  const { x, y, items, title, target, align = 'start' } = state
  const ref = useRef<HTMLDivElement>(null)
  const opener = useRef(document.activeElement)
  const [position, setPosition] = useState({ left: x, top: y, visible: false, above: false })

  useEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const left = align === 'end' ? x - width : x
    const top = Math.min(y, window.innerHeight - height - 4)
    setPosition({
      left: Math.max(4, Math.min(left, window.innerWidth - width - 4)),
      top,
      visible: true,
      above: top + height / 2 < y,
    })
  }, [x, y, align])

  useEffect(() => {
    target?.setAttribute('data-menu-open', '')
    return () => target?.removeAttribute('data-menu-open')
  }, [target])

  const enabledItems = () => [...(ref.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])]

  useEffect(() => {
    if (position.visible) enabledItems()[0]?.focus()
  }, [position.visible])

  useEffect(
    () => () => {
      if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus()
    },
    [],
  )

  useEffect(() => {
    const onPointerDown = (e: globalThis.MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose()
    }
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  const moveFocus = (e: KeyboardEvent) => {
    const buttons = enabledItems()
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[e.key]
    if (next === undefined || buttons.length === 0) return
    e.preventDefault()
    buttons[(next + buttons.length) % buttons.length].focus()
  }

  return (
    <div
      ref={ref}
      className={clsx('context-menu', position.visible && `context-menu-${position.above ? 'above' : 'below'}`)}
      role="menu"
      aria-label={title}
      onKeyDown={moveFocus}
      style={{
        left: position.left,
        top: position.top,
        visibility: position.visible ? 'visible' : 'hidden',
      }}
    >
      {title && (
        <div className="context-menu-title" title={title} aria-hidden="true">
          {title}
        </div>
      )}
      {items.map((item) => (
        <Fragment key={item.label}>
          {item.separatorBefore && <div className="context-menu-separator" role="separator" />}
          <button
            type="button"
            role="menuitem"
            className={clsx('context-menu-item', item.destructive && 'context-menu-item-destructive')}
            disabled={item.disabled}
            onClick={() => {
              onClose()
              item.onClick()
            }}
          >
            {item.icon && <item.icon size={14} strokeWidth={1.75} aria-hidden="true" />}
            {item.label}
          </button>
        </Fragment>
      ))}
    </div>
  )
}

export default ContextMenu

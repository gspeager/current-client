import clsx from 'clsx'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import './ContextMenu.scss'

export interface ContextMenuItem {
  label: string
  onClick?: () => void
  // A menu of its own, opened from this item.
  items?: ContextMenuItem[]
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

  useEffect(() => {
    if (position.visible) enabledItems(ref.current)[0]?.focus()
  }, [position.visible])

  const focusOpener = () => {
    if (opener.current instanceof HTMLElement && opener.current.isConnected) opener.current.focus()
  }
  useEffect(() => focusOpener, [])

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
    if (e.key === 'Tab') {
      e.preventDefault()
      onClose()
      return
    }
    const buttons = enabledItems(document.activeElement?.closest('[role="menu"]') ?? null)
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: buttons.length - 1 }[e.key]
    if (next === undefined || buttons.length === 0) return
    e.preventDefault()
    buttons[(next + buttons.length) % buttons.length].focus()
  }

  const run = (item: ContextMenuItem) => {
    // First, so a dialog the item opens gives the focus back there.
    focusOpener()
    onClose()
    item.onClick?.()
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
      <MenuItems items={items} onRun={run} />
    </div>
  )
}

// The items of one menu, not those of a menu inside it.
const enabledItems = (menu: Element | null) =>
  [...(menu?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])].filter(
    (button) => button.closest('[role="menu"]') === menu,
  )

function MenuItems({ items, onRun }: { items: ContextMenuItem[]; onRun: (item: ContextMenuItem) => void }) {
  const [open, setOpen] = useState<string | null>(null)
  return items.map((item) => (
    <Fragment key={item.label}>
      {item.separatorBefore && <div className="context-menu-separator" role="separator" />}
      {item.items ? (
        <SubMenu
          item={item}
          open={open === item.label}
          onOpenChange={(show) => setOpen(show ? item.label : null)}
          onRun={onRun}
        />
      ) : (
        <button
          type="button"
          role="menuitem"
          tabIndex={-1}
          className={clsx('context-menu-item', item.destructive && 'context-menu-item-destructive')}
          disabled={item.disabled}
          onClick={() => onRun(item)}
          onMouseEnter={() => setOpen(null)}
        >
          {item.icon && <item.icon size={14} strokeWidth={1.75} aria-hidden="true" />}
          {item.label}
        </button>
      )}
    </Fragment>
  ))
}

interface SubMenuProps {
  item: ContextMenuItem
  open: boolean
  onOpenChange: (open: boolean) => void
  onRun: (item: ContextMenuItem) => void
}

// Beside its item, or on its other side where the window ends. The pointer opens it
// by resting on the item; the keyboard with Enter or the right arrow.
function SubMenu({ item, open, onOpenChange, onRun }: SubMenuProps) {
  const button = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const byKey = useRef(false)

  useLayoutEffect(() => {
    const el = menu.current
    if (!open || !el || !button.current) return
    const at = button.current.getBoundingClientRect()
    const { width, height } = el.getBoundingClientRect()
    el.style.left = `${at.right + width > window.innerWidth - 4 ? at.left - width : at.right}px`
    el.style.top = `${Math.max(4, Math.min(at.top - 4, window.innerHeight - height - 4))}px`
    if (byKey.current) enabledItems(el)[0]?.focus()
    byKey.current = false
  }, [open])

  return (
    <>
      <button
        ref={button}
        type="button"
        role="menuitem"
        tabIndex={-1}
        aria-haspopup="menu"
        aria-expanded={open}
        className="context-menu-item"
        onMouseEnter={() => onOpenChange(true)}
        onClick={(e) => {
          byKey.current = e.detail === 0
          onOpenChange(true)
        }}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowRight') return
          e.preventDefault()
          byKey.current = true
          onOpenChange(true)
        }}
      >
        {item.label}
        <ChevronRight size={14} strokeWidth={1.75} className="context-menu-more" aria-hidden="true" />
      </button>
      {open && (
        <div
          ref={menu}
          role="menu"
          aria-label={item.label}
          className="context-menu context-submenu"
          onKeyDown={(e) => {
            if (e.key !== 'ArrowLeft') return
            e.preventDefault()
            e.stopPropagation()
            onOpenChange(false)
            button.current?.focus()
          }}
        >
          <MenuItems items={item.items ?? []} onRun={onRun} />
        </div>
      )}
    </>
  )
}

export default ContextMenu

import clsx from 'clsx'
import type { ReactNode } from 'react'
import { ariaShortcut, shortcutLabel } from '../../lib/shortcuts'
import './Tab.scss'

// Its container takes useSlidingMarker's ref.
interface TabProps {
  active: boolean
  onClick: () => void
  children: ReactNode
  // The accessible name, when the children's text would not read as one.
  label?: string
  // A view that is off: dimmed and labelled off, with why in its tooltip; a click still
  // goes somewhere, such as the setting that turns it on.
  off?: string
  // What the view is for, in the tooltip.
  about?: string
  // Such as mod+1; shown in the tooltip and given to assistive tech.
  shortcut?: string
}

function Tab({ active, onClick, children, label, off, about, shortcut }: TabProps) {
  const keys = shortcut && shortcutLabel(shortcut)
  return (
    <button
      type="button"
      className={clsx('tab', active ? 'tab-active' : off && 'tab-off')}
      onClick={onClick}
      aria-label={label}
      aria-current={active ? 'page' : undefined}
      title={off ?? (about && keys ? `${about} (${keys})` : (about ?? keys))}
      aria-keyshortcuts={shortcut && ariaShortcut(shortcut)}
    >
      <span className={clsx('sliding-marker', active && 'sliding-marker-active')} />
      {children}
      {off && <span className="tab-off-label">off</span>}
    </button>
  )
}

export default Tab

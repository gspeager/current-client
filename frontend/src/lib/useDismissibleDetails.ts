import { useEffect, useRef } from 'react'
import { useEventListener, useOnClickOutside } from 'usehooks-ts'

// Chromium keeps the style of what a closed <details> hides, so an animation
// plays only the first time it opens unless it's started over. An observer runs
// before the menu is painted, and the toggle event after.
const restarts = new MutationObserver((changes) => {
  for (const { target } of changes) {
    const menu = (target as HTMLDetailsElement).lastElementChild as HTMLElement | null
    if (!(target as HTMLDetailsElement).open || !menu) continue
    menu.style.animation = 'none'
    void menu.offsetWidth
    menu.style.animation = ''
  }
})

// Closes a <details> menu on Escape or a click outside it. Setting .open fires
// the element's toggle event, so a controlled menu's onToggle still sees it.
export function useDismissibleDetails() {
  const ref = useRef<HTMLDetailsElement>(null)
  const lastFocus = useRef<Node | null>(null)
  const close = () => {
    if (ref.current?.open) ref.current.open = false
  }
  useOnClickOutside(ref, close)
  useEventListener('keydown', (e) => {
    const menu = ref.current
    if (e.key !== 'Escape' || !menu?.open) return
    const inside = menu.contains(document.activeElement)
    close()
    // Focus inside the menu would be lost with it.
    if (inside) menu.querySelector('summary')?.focus()
  })
  // Tabbing out of the menu closes it, so it doesn't stay over what has focus.
  useEventListener('focusin', (e) => {
    const menu = ref.current
    if (menu?.open && menu.contains(lastFocus.current) && !menu.contains(e.target as Node)) close()
    lastFocus.current = e.target as Node
  })
  useEffect(() => {
    if (ref.current) restarts.observe(ref.current, { attributeFilter: ['open'] })
  })
  return ref
}

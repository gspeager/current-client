const visible = (el: HTMLElement) => el.getClientRects().length > 0

// Moves focus between the app's panes, marked with data-pane in reading order.
// A pane holding smaller panes defers to them.
export function cyclePanes(backwards: boolean, root: Document | HTMLElement = document) {
  const shown = [...root.querySelectorAll<HTMLElement>('[data-pane]')].filter(visible)
  const panes = shown.filter((p) => !shown.some((other) => other !== p && p.contains(other)))
  if (panes.length === 0) return
  const active = document.activeElement
  let at = panes.findIndex((p) => p.contains(active))
  if (at === -1 && active && active !== document.body) {
    // On a panel around panes, such as one just opened: the first of them is next.
    const first = panes.findIndex((p) => active.contains(p))
    if (first !== -1) at = backwards ? first : first - 1
  }
  const next = panes[(at + (backwards ? -1 : 1) + panes.length) % panes.length]
  const target =
    [...next.querySelectorAll<HTMLElement>('[tabindex="0"]')].find(visible) ??
    [...next.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input, select, textarea, summary')].find(
      visible,
    )
  target?.focus()
}

// The first thing to act on in the view on screen: its list's stop, else its first control.
export function focusMain() {
  const list = [...document.querySelectorAll<HTMLElement>('[data-pane="main"] [data-roving] [tabindex="0"]')].find(
    visible,
  )
  if (list) {
    list.focus()
    return
  }
  // A view with no list, such as Activity: the view itself takes focus.
  const views = [...document.querySelectorAll<HTMLElement>('[data-pane="main"] > *')].filter(visible)
  const view = views[0]
  if (view) {
    view.tabIndex = -1
    view.focus({ preventScroll: true })
  }
}

// Where focus goes when a dialog closes: back where it was, else into the main pane.
export function restoreFocus(previous: Element | null) {
  if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body && visible(previous)) {
    previous.focus()
    return
  }
  focusMain()
}

// For a view that may still be mounting: keeps trying for about half a second.
export function focusMainSoon(tries = 30) {
  focusMain()
  const onList = document.activeElement?.closest('[data-roving]')
  if (!onList && tries > 0) requestAnimationFrame(() => focusMainSoon(tries - 1))
}

const GAP = 6
const WIDTH = 320

// Where a hover card goes for a round mark drawn in an element: below it, or above
// it low in the window.
export function cardPlace(
  element: Element,
  { x, y, radius }: { x: number; y: number; radius: number },
): { top?: number; bottom?: number; left: number } {
  const bounds = element.getBoundingClientRect()
  const left = Math.max(GAP, Math.min(bounds.left + x - radius, window.innerWidth - WIDTH - GAP))
  const below = bounds.top + y + radius + GAP
  return below < window.innerHeight * 0.6
    ? { top: below, left }
    : { bottom: window.innerHeight - (bounds.top + y - radius - GAP), left }
}

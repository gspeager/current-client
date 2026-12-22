import { useLayoutEffect, useRef } from 'react'
import './useSlidingMarker.scss'

interface SlidingMarkerOptions {
  // What the choice belongs to, such as a repository. A new one's marker is just there.
  scope?: string
  // False when the choice changed without anyone making it.
  picked?: boolean
}

// Slides the marker of the active item from the last one's place. Every item holds a
// .sliding-marker, and the active item's is shown where it belongs, so only the way
// there is measured: text or a window that changes size needs nothing.
export function useSlidingMarker<T extends HTMLElement>(
  active: string,
  { scope = '', picked = true }: SlidingMarkerOptions = {},
) {
  const container = useRef<T | null>(null)
  const last = useRef<{ marker: HTMLElement | null; scope: string }>({ marker: null, scope })

  useLayoutEffect(() => {
    const from = last.current
    const marker = container.current?.querySelector<HTMLElement>('.sliding-marker-active') ?? null
    last.current = { marker, scope }
    if (!marker || !from.marker?.isConnected || from.marker === marker || from.scope !== scope || !picked) return

    const start = from.marker.getBoundingClientRect()
    marker.style.transition = 'none'
    marker.style.transform = 'none'
    const end = marker.getBoundingClientRect()
    if (start.width > 0 && end.width > 0) {
      marker.style.transform = `translateX(${start.left - end.left}px) scaleX(${start.width / end.width})`
      marker.getBoundingClientRect()
    }
    marker.style.transition = ''
    marker.style.transform = ''
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only a new choice slides
  }, [active, scope])

  return container
}

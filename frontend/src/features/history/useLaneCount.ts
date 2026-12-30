import { useEffect, useState } from 'react'
import type { GraphNode } from '@current-client-bindings/app'

const SHRINK_AFTER_MS = 400

// The lanes the rows on screen use. Grows at once, so none is cut off, and
// shrinks once scrolling rests, so the text beside the graph holds still.
export function useLaneCount(nodes: GraphNode[]): number {
  const needed = Math.max(
    1,
    ...nodes.flatMap((n) => [n.lane, ...n.passThrough, ...n.parentLanes, ...n.convergingLanes].map((l) => l + 1)),
  )
  const [count, setCount] = useState(needed)
  if (needed > count) setCount(needed)
  useEffect(() => {
    if (needed >= count) return
    const timer = setTimeout(() => setCount(needed), SHRINK_AFTER_MS)
    return () => clearTimeout(timer)
  }, [needed, count])
  return Math.max(needed, count)
}

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { useEventCallback } from 'usehooks-ts'
import { canvasPainter } from '../../lib/picture'
import { reducedMotion } from '../../lib/reducedMotion'
import { useCanvas, useElementSize } from '../../lib/useCanvas'
import { drawMap, readMapColors } from './drawMap'
import { folderOf } from './folderAreas'
import {
  headerAt,
  layoutMap,
  neighbor,
  tileAt,
  type Direction,
  type MapItem,
  type MapLayout,
  type Tile,
} from './mapLayout'
import './CodeMap.scss'

const DIRECTIONS: Record<string, Direction> = {
  ArrowLeft: 'left',
  ArrowRight: 'right',
  ArrowUp: 'up',
  ArrowDown: 'down',
}

interface CodeMapProps {
  items: MapItem[]
  // The folder that fills the map.
  root: string
  label: string
  // A tile in words, so nothing rests on its color alone.
  describe: (item: MapItem) => string
  onOpen: (item: MapItem) => void
  onMenu?: (e: MouseEvent | KeyboardEvent, item: MapItem) => void
  onRoot: (folder: string) => void
  // The tile pointed at or focused.
  onActive: (item: MapItem | null) => void
  onLayout: (layout: MapLayout) => void
  // The file being written now, or null. Unset, the steps don't stand for time.
  live?: string | null
}

// The folder one step into the map that holds the file, or null when it's directly
// in the folder that fills it.
export function stepInto(layout: MapLayout, root: string, path: string): string | null {
  const holders = layout.folders.filter((folder) => path.startsWith(`${folder.path}/`) && folder.path !== root)
  return holders.sort((a, b) => a.path.length - b.path.length)[0]?.path ?? null
}

const boxOf = (tile: Tile) => ({
  left: tile.x0,
  top: tile.y0,
  width: tile.x1 - tile.x0,
  height: tile.y1 - tile.y0,
})

// The file that has just gone down a step, in the color it had. When several do at
// once, they change without a fade.
function useCooling(layout: MapLayout, on: boolean) {
  const [last, setLast] = useState(layout)
  const [cooling, setCooling] = useState<{ path: string; color: string } | null>(null)
  if (last !== layout) {
    setLast(layout)
    const was = new Map(last.tiles.map(({ item }) => [item.path, item.step]))
    const cooled = on ? layout.tiles.filter(({ item }) => !item.status && item.step < was.get(item.path)!) : []
    const [tile] = cooled
    setCooling(
      cooled.length === 1
        ? { path: tile.item.path, color: `var(--folder-${tile.item.slot || 'other'}-${was.get(tile.item.path)})` }
        : null,
    )
  }
  return cooling
}

// Tens of thousands of tiles, so they're drawn on a canvas, with one element over
// it for the tile that's pointed at or focused.
function CodeMap({ items, root, label, describe, onOpen, onMenu, onRoot, onActive, onLayout, live }: CodeMapProps) {
  const box = useRef<HTMLDivElement>(null)
  const size = useElementSize(box)
  const [active, setActive] = useState<string | null>(null)
  const [overHeader, setOverHeader] = useState<string | null>(null)
  const [focused, setFocused] = useState(false)
  const [pointed, setPointed] = useState(false)

  const layout = useMemo(() => layoutMap(items, root, size.width, size.height), [items, root, size])
  const index = useMemo(() => layout.tiles.findIndex((tile) => tile.item.path === active), [layout, active])
  // The active tile stays chosen while focus is elsewhere, such as in what was opened
  // from it, and is only highlighted while the map is focused or pointed at.
  const tile = focused || pointed ? layout.tiles[index] : undefined

  const reportLayout = useEventCallback(onLayout)
  const reportActive = useEventCallback(onActive)
  useEffect(() => {
    reportLayout(layout)
  }, [layout, reportLayout])
  useEffect(() => {
    reportActive(tile?.item ?? null)
  }, [tile?.item, reportActive])

  const canvas = useCanvas(layout, (context, shape, el) => drawMap(canvasPainter(context), shape, readMapColors(el)))

  const cooling = useCooling(layout, live === null)
  const moving = reducedMotion() ? undefined : layout.tiles.find((t) => t.item.path === (live ?? cooling?.path))

  const at = (e: MouseEvent) => {
    const bounds = box.current!.getBoundingClientRect()
    const x = e.clientX - bounds.left
    const y = e.clientY - bounds.top
    const header = headerAt(layout, x, y)
    return { header, tile: header ? undefined : layout.tiles[tileAt(layout, x, y)] }
  }

  const onMouseMove = (e: MouseEvent) => {
    const found = at(e)
    setPointed(true)
    setActive(found.tile?.item.path ?? null)
    setOverHeader(found.header?.path ?? null)
  }

  const onClick = (e: MouseEvent) => {
    const found = at(e)
    if (found.header) onRoot(found.header.path)
    else if (found.tile) onOpen(found.tile.item)
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return
    const go = (next: number) => {
      const item = layout.tiles[next]?.item
      if (item) setActive(item.path)
    }
    const direction = DIRECTIONS[e.key]
    if (direction) go(index < 0 ? 0 : neighbor(layout, index, direction))
    // Every tile in turn, since an arrow may never land on one.
    else if (e.key === 'PageDown') go(index + 1)
    else if (e.key === 'PageUp') go(index - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(layout.tiles.length - 1)
    else if (e.key === 'Enter' && e.shiftKey && tile) {
      const into = stepInto(layout, root, tile.item.path)
      if (into !== null) onRoot(into)
    } else if (e.key === 'Enter' && tile) onOpen(tile.item)
    else if ((e.key === 'Backspace' || e.key === 'Escape') && root !== '') onRoot(folderOf(root))
    else if (onMenu && tile && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) onMenu(e, tile.item)
    else return
    e.preventDefault()
  }

  const facts = tile && describe(tile.item)
  const header = layout.folders.find((folder) => folder.header && folder.path === overHeader)
  return (
    <div
      ref={box}
      className="code-map"
      role="listbox"
      aria-label={label}
      aria-activedescendant={tile ? 'code-map-tile' : undefined}
      tabIndex={0}
      title={header ? `Open ${header.path}` : facts}
      onMouseMove={onMouseMove}
      onMouseLeave={() => {
        setOverHeader(null)
        setPointed(false)
      }}
      onClick={onClick}
      onContextMenu={(e) => {
        const found = at(e)
        if (found.tile && onMenu) onMenu(e, found.tile.item)
      }}
      onKeyDown={onKeyDown}
      onFocus={() => {
        setFocused(true)
        if (index < 0 && layout.tiles.length > 0) setActive(layout.tiles[0].item.path)
      }}
      onBlur={() => setFocused(false)}
    >
      <canvas ref={canvas} className="code-map-canvas" aria-hidden="true" />
      {moving && (
        <div
          key={moving.item.path}
          className={live ? 'code-map-live' : 'code-map-cooling'}
          style={{ ...boxOf(moving), background: live ? undefined : cooling?.color }}
        />
      )}
      {tile && (
        <div
          id="code-map-tile"
          className="code-map-tile"
          role="option"
          aria-selected="true"
          aria-label={facts}
          aria-posinset={index + 1}
          aria-setsize={layout.tiles.length}
          style={boxOf(tile)}
        />
      )}
    </div>
  )
}

export default CodeMap

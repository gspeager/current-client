import type { FileVersionInfo } from '@current-client-bindings/app'
import { cut, type Painter } from '../../lib/picture'
import {
  drawTags,
  drawTicks,
  GAP_LABEL,
  HOUR,
  MAX_RADIUS,
  placeTags,
  radiusFinder,
  TAG_ROW,
  timeAxis,
  usualMost,
  type AxisColors,
  type PlacedTag,
  type TimeAxis,
} from '../../lib/timeAxis'
import { plural } from '../../lib/plural'

const EDGE = 8
const PLOT_TOP = TAG_ROW + 2
const PLOT_BOTTOM = PLOT_TOP + 2 * MAX_RADIUS + 4
// Added lines go up from here and removed lines down.
const BARS_Y = PLOT_BOTTOM + 14
const MOST_BAR = 12
const BAR = 3
// The pixels a version needs for its bubble to be drawn at full size.
const ROOM = 12
const CROWDED_RADIUS = 5
const BOTTOM = BARS_Y + MOST_BAR + 2
export const FILE_TIMELINE_HEIGHT = BOTTOM + TAG_ROW
const CENTER = (PLOT_TOP + PLOT_BOTTOM) / 2
const NAME_ROOM = 220
const DATA = { face: 'data' } as const

export interface FileBubble {
  // The version's place in the list.
  index: number
  x: number
  y: number
  radius: number
}

export interface FileTimelineLayout extends TimeAxis {
  width: number
  height: number
  // From 1 with room for every version, down to 0.
  room: number
  // The largest drawn first, so a smaller one over it can still be pointed at.
  bubbles: FileBubble[]
  bars: { x: number; added: number; removed: number }[]
  tags: PlacedTag[]
  // Where the name changed, and the old name where there's room for it.
  renames: { x: number; name: PlacedTag | null }[]
  // The versions' places in the list by date, the earliest first. A rebase can
  // leave the list in another order.
  order: number[]
}

// None for a binary version or one not counted.
const changedLines = ({ added, removed }: FileVersionInfo) => added + removed

export function layoutFileTimeline(
  versions: FileVersionInfo[],
  tags: { name: string; date: string }[],
  width: number,
): FileTimelineLayout {
  const times = versions.map((version) => Date.parse(version.date))
  const first = times.reduce((a, b) => Math.min(a, b), Infinity)
  const last = times.reduce((a, b) => Math.max(a, b), -Infinity)
  // A file with one version is drawn in the middle.
  const start = first === last ? first - HOUR : first
  const end = first === last ? last + HOUR : last
  const { xOf, ticks, gap } = timeAxis(
    first === last ? [] : times,
    start,
    end,
    EDGE + MAX_RADIUS,
    Math.max(EDGE + MAX_RADIUS + 1, width - EDGE - MAX_RADIUS),
  )

  const counted = versions.filter((version) => version.counted && !version.binary)
  const room = Math.min(1, width / versions.length / ROOM)
  const radius = radiusFinder(counted.map(changedLines), Math.max(CROWDED_RADIUS, MAX_RADIUS * Math.sqrt(room)))
  const bar = barFinder(counted.map((version) => Math.max(version.added, version.removed)))
  const bubbles = versions.map((version, index) => ({
    index,
    x: xOf(times[index]),
    y: CENTER,
    radius: radius(changedLines(version)),
  }))

  const renamed = versions.flatMap((version, index) =>
    version.oldPath
      ? [
          {
            x: bubbles[index].x,
            name: `${version.copied ? 'from' : 'was'} ${cut(version.oldPath, NAME_ROOM, DATA, 'left')}`,
          },
        ]
      : [],
  )
  const right = width - EDGE
  const names = placeTags(renamed, EDGE, right, 1)
  const inRange = tags.flatMap(({ name, date }) => {
    const time = Date.parse(date)
    return time >= start && time <= end ? [{ name, x: xOf(time) }] : []
  })
  const taken = names.placed.flatMap(({ x, width }) => [x, x + width])
  return {
    width,
    height: FILE_TIMELINE_HEIGHT,
    room,
    bubbles: [...bubbles].sort((a, b) => b.radius - a.radius),
    bars: versions.map(({ added, removed }, i) => ({ x: bubbles[i].x, added: bar(added), removed: bar(removed) })),
    tags: placeTags(inRange, EDGE, right, 1, taken).placed,
    renames: renamed.map(({ x, name }) => ({
      x,
      name:
        names.placed.find((placed) => placed.name === name && x >= placed.x && x <= placed.x + placed.width) ?? null,
    })),
    order: versions.map((_, index) => index).sort((a, b) => times[a] - times[b] || b - a),
    ticks,
    gap,
  }
}

// By the square root, as the bubbles' radii are, so a few lines still show beside many.
function barFinder(lines: number[]): (lines: number) => number {
  const reference = usualMost(lines)
  return (n) => (n === 0 ? 0 : Math.max(1, MOST_BAR * Math.sqrt(Math.min(n, reference) / reference)))
}

export function bubbleAt({ bubbles }: FileTimelineLayout, x: number, y: number): number | null {
  const reach = (bubble: FileBubble) => Math.hypot(bubble.x - x, bubble.y - y) - Math.max(bubble.radius, 5)
  for (let i = bubbles.length - 1; i >= 0; i--) if (reach(bubbles[i]) <= 0) return bubbles[i].index
  return null
}

export interface FileTimelineColors extends AxisColors {
  fill: string
  added: string
  removed: string
}

export function readFileTimelineColors(element: Element): FileTimelineColors {
  const style = getComputedStyle(element)
  const token = (name: string) => style.getPropertyValue(name).trim()
  return {
    grid: token('--surface-high'),
    muted: token('--on-surface-variant'),
    outline: token('--outline'),
    folder: token('--surface-container'),
    name: token('--on-surface'),
    fill: token('--on-surface-variant'),
    added: token('--diff-add-rule'),
    removed: token('--diff-del-rule'),
  }
}

export function drawFileTimeline(painter: Painter, layout: FileTimelineLayout, colors: FileTimelineColors) {
  drawTicks(painter, layout, PLOT_TOP, BOTTOM, colors)
  const [x0, x1] = [EDGE, layout.width - EDGE]
  const ruled = layout.gap ? [x0, layout.gap.x0 + 8, layout.gap.x1 - 8, x1] : [x0, x1]
  for (let i = 0; i < ruled.length; i += 2) painter.line(ruled[i], BARS_Y, ruled[i + 1], BARS_Y, colors.grid)
  if (layout.gap) {
    const { x0, x1, label } = layout.gap
    painter.text((x0 + x1) / 2, CENTER + 4, label, { ...GAP_LABEL, color: colors.muted, align: 'center' })
  }
  drawTags(painter, layout.tags, BOTTOM, colors)
  for (const { x, name } of layout.renames) {
    painter.line(x, name ? name.y + 16 : PLOT_TOP - 6, x, BOTTOM, colors.muted)
    if (name) painter.text(name.x + 4, name.y + 12, name.name, { ...DATA, color: colors.name })
  }
  painter.within(0, 0, 0.3, () => {
    for (const { x, y, radius } of layout.bubbles) painter.circle(x, y, radius, { fill: colors.fill })
  })
  painter.within(0, 0, Math.max(0.3, layout.room), () => {
    for (const { x, y, radius } of layout.bubbles) painter.circle(x, y, radius, { stroke: colors.fill })
  })
  const width = layout.room < 0.2 ? 1 : BAR
  for (const { x, added, removed } of layout.bars) {
    if (added) painter.rect(x - width / 2, BARS_Y - added, width, added, colors.added)
    if (removed) painter.rect(x - width / 2, BARS_Y, width, removed, colors.removed)
  }
}

export function renameWords({ oldPath, copied }: FileVersionInfo): string {
  return oldPath && `${copied ? 'copied' : 'renamed'} from ${oldPath}`
}

// What the commit did to the file's lines, in words.
export function lineWords({ counted, binary, added, removed }: FileVersionInfo): string {
  if (!counted) return 'lines not counted'
  if (binary) return 'binary'
  if (added === 0 && removed === 0) return 'no lines changed'
  const parts = [added > 0 && `${plural(added, 'line')} added`, removed > 0 && `${plural(removed, 'line')} removed`]
  return parts.filter(Boolean).join(', ')
}

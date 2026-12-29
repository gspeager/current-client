import { textWidth } from '../../lib/picture'
import {
  DAY,
  HOUR,
  MAX_RADIUS,
  placeTags,
  radiusFinder,
  TAG_ROW,
  timeAxis,
  type PlacedTag,
  type TimeAxis,
} from '../../lib/timeAxis'
import type { Entry, Lane } from './timelineLanes'

export const LANE = 52
// The most a lane grows to fill a tall view.
const MOST_LANE = LANE * 3
const MOST_TAG_ROWS = 2
export const TICK_ROW = 28
export const AXIS = 34
// The "More below" cue under the axis, while lanes are past the view's end.
export const CUE = 24
const GUTTER = { least: 120, most: 260 }
const RIGHT = 16

export interface PlacedBubble {
  entry: number
  lane: number
  x: number
  y: number
  radius: number
}

export interface TimelineLayout extends TimeAxis {
  tags: PlacedTag[]
  width: number
  height: number
  // Whether lanes are past the end of the view's height.
  more: boolean
  gutter: number
  lanes: { lane: Lane; label: string; y: number }[]
  entries: Entry[]
  // Each entry's x.
  xs: number[]
  // The largest drawn first, so a smaller one over it can still be pointed at.
  bubbles: PlacedBubble[]
  // Where the tick row and the lanes start and end.
  top: number
  bottom: number
  now: number | null
}

export const authorName = ({ name, email }: { name: string; email: string }) => name || email || 'Unknown author'

export const laneName = (lane: Lane) =>
  lane.author !== undefined
    ? lane.author
      ? authorName(lane.author)
      : 'Other authors'
    : lane.path === null
      ? 'Other folders'
      : lane.path || 'Top folder'

const DATA = { face: 'data' } as const
// An author's name is a name, not data; its badge is wider than a folder's dot.
export const AUTHOR_LABEL = { face: 'ui', size: 12 } as const
const labelWidth = (lane: Lane, label: string) =>
  lane.author !== undefined ? textWidth(label, AUTHOR_LABEL) + 44 : textWidth(label, DATA) + 36

// From since, or the first entry, to now when the range reaches it, or else the last.
// With nothing committed and no since, the day up to now.
export function layoutTimeline(
  lanes: Lane[],
  entries: Entry[],
  tags: { name: string; sha: string }[],
  { since, now }: { since: number | null; now: number | null },
  width: number,
  // The view's height, which the lanes share when it's more than they need.
  height = 0,
): TimelineLayout {
  const times = entries.map((entry) => entry.time)
  const end = now ?? Math.max(...times, since ?? 0)
  const first = since ?? Math.min(...times, end)
  const start = Math.min(first, end - (first < end || since !== null ? HOUR : DAY))
  const labels = lanes.map(laneName)
  const gutter = Math.round(
    Math.min(
      Math.max(GUTTER.least, ...labels.map((label, i) => labelWidth(lanes[i], label))),
      GUTTER.most,
      width * 0.35,
    ),
  )
  const left = gutter + MAX_RADIUS
  const right = Math.max(left + 1, width - RIGHT - MAX_RADIUS)
  const { xOf, ticks, gap } = timeAxis(times, start, end, left, right)
  const xs = entries.map((entry) => xOf(entry.time))
  const nowX = now === null ? null : xOf(now)

  const tagged = new Map(tags.map((tag) => [tag.sha, tag.name]))
  const names = entries.flatMap((entry, i) => {
    const name = entry.sha && tagged.get(entry.sha)
    return name ? [{ name, x: xs[i] }] : []
  })
  // The first row keeps room for "now".
  const { placed, rows } = placeTags(names, gutter, width, MOST_TAG_ROWS, nowX === null ? [] : [nowX - 20, nowX + 20])

  const top = Math.max(1, rows) * TAG_ROW
  const lanesTop = top + TICK_ROW
  const room = height - lanesTop - AXIS
  const more = height > 0 && lanes.length * LANE > room
  // With more lanes than fit, the view ends exactly on a whole lane, above the cue: a
  // pixel left over would show the top of the next lane's bubble.
  const inView = more ? Math.max(1, Math.floor((room - CUE) / LANE)) : Math.max(1, lanes.length)
  const share = (room - (more ? CUE : 0)) / inView
  const lane = Math.min(MOST_LANE, Math.max(LANE, more ? share : Math.floor(share)))
  const laneY = (i: number) => Math.round(lanesTop + i * lane + lane / 2)
  const bottom = Math.round(lanesTop + lanes.length * lane)
  const radius = radiusFinder(entries.flatMap((entry) => entry.bubbles.map((bubble) => bubble.lines)))
  const bubbles = entries
    .flatMap((entry, i) =>
      entry.bubbles.map((bubble) => ({
        entry: i,
        lane: bubble.lane,
        x: xs[i],
        y: laneY(bubble.lane),
        radius: radius(bubble.lines),
      })),
    )
    .sort((a, b) => b.radius - a.radius)
  return {
    width,
    height: bottom + AXIS,
    more,
    gutter,
    lanes: lanes.map((folder, i) => ({ lane: folder, label: labels[i], y: laneY(i) })),
    entries,
    xs,
    bubbles,
    ticks,
    gap,
    tags: placed,
    top,
    bottom,
    now: nowX,
  }
}

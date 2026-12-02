import { textWidth } from '../../lib/picture'
import { plural } from '../../lib/plural'
import type { Entry, Lane } from './timelineLanes'

export const LANE = 52
// The most a lane grows to fill a tall view.
const MOST_LANE = LANE * 3
export const MAX_RADIUS = 24
export const MIN_RADIUS = 2.5
const TAG_ROW = 22
const MOST_TAG_ROWS = 2
export const TICK_ROW = 28
const AXIS = 28
// The "More below" cue under the axis, while lanes are past the view's end.
export const CUE = 20
const GUTTER = { least: 120, most: 260 }
const RIGHT = 16
const HOUR = 3_600_000
const DAY = 24 * HOUR
// The fewest pixels between two times on the axis.
const TICK_ROOM = 96
// The room around the words a long stretch with no commits is drawn as.
const BREAK_PAD = 12

export interface PlacedBubble {
  entry: number
  lane: number
  x: number
  y: number
  radius: number
}

export interface PlacedTag {
  name: string
  x: number
  y: number
  width: number
}

export interface TimelineLayout {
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
  ticks: { x: number; label: string }[]
  // A stretch with no commits, left out of the axis so the rest has room.
  gap: { x0: number; x1: number; label: string } | null
  tags: PlacedTag[]
  // Where the tick row and the lanes start and end.
  top: number
  bottom: number
  now: number | null
}

// A bubble's area is in proportion to its lines up to a reference, the size of all
// but the largest few, so one huge commit doesn't shrink the rest to dots.
export function radiusFinder(lines: number[]): (lines: number) => number {
  const sorted = [...lines].sort((a, b) => a - b)
  const reference = Math.max(1, sorted[Math.round((sorted.length - 1) * 0.95)] ?? 1)
  return (n) => Math.max(MIN_RADIUS, MAX_RADIUS * Math.sqrt(Math.min(n, reference) / reference))
}

const STEPS = [HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR, DAY, 2 * DAY, 7 * DAY, 14 * DAY]
const MONTHS = [1, 3, 6, 12]

// Times on the hour, day, Monday or first of a month, local time, as far apart as
// the width needs.
export function timeTicks(start: number, end: number, width: number): { time: number; label: string }[] {
  const most = Math.max(1, Math.floor(width / TICK_ROOM))
  const span = end - start
  const step = STEPS.find((s) => span / s <= most)
  const times: number[] = []
  if (step !== undefined) {
    const at = new Date(start)
    if (step < DAY) at.setMinutes(0, 0, 0)
    else at.setHours(0, 0, 0, 0)
    if (step >= 7 * DAY) at.setDate(at.getDate() - ((at.getDay() + 6) % 7))
    for (; at.getTime() <= end; step < DAY ? at.setHours(at.getHours() + 1) : at.setDate(at.getDate() + step / DAY)) {
      if (at.getTime() >= start && (step >= DAY || at.getHours() % (step / HOUR) === 0)) times.push(at.getTime())
    }
  } else {
    const months = MONTHS.find((m) => span / (m * 30 * DAY) <= most) ?? Math.ceil(span / (most * 365 * DAY)) * 12
    const at = new Date(start)
    at.setHours(0, 0, 0, 0)
    at.setDate(1)
    at.setMonth(at.getMonth() - (at.getMonth() % months))
    for (; at.getTime() <= end; at.setMonth(at.getMonth() + months)) {
      if (at.getTime() >= start) times.push(at.getTime())
    }
  }
  // Within a day, midnight is named by its date.
  const label = (date: Date): Intl.DateTimeFormatOptions =>
    step === undefined
      ? { month: 'short', year: 'numeric' }
      : step < DAY && date.getHours() > 0
        ? { hour: 'numeric', minute: '2-digit' }
        : { month: 'short', day: 'numeric' }
  return times.map((time) => {
    const date = new Date(time)
    return { time, label: date.toLocaleString(undefined, label(date)) }
  })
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
export const GAP_LABEL = { ...DATA, size: 11 }

// The longest stretch with no commits, when it's more than half of the range. It ends
// a little before the next commit, and leaves a day or more after it.
function longGap(points: number[], start: number, end: number): { from: number; to: number } | null {
  const sorted = [...points].sort((a, b) => a - b)
  let from = start
  let next = start
  sorted.forEach((time, i) => {
    if (i > 0 && time - sorted[i - 1] > next - from) [from, next] = [sorted[i - 1], time]
  })
  const to = Math.max(from, Math.min(next - (end - next) * 0.05, end - DAY))
  return to - from > (end - start) / 2 ? { from, to } : null
}

const lasting = (time: number) =>
  time >= 2 * DAY ? plural(Math.round(time / DAY), 'day') : plural(Math.max(1, Math.round(time / HOUR)), 'hour')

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
  const gap = longGap([start, ...times, end], start, end)
  // What's drawn of the range: all of it, or what's before the gap and what's after.
  const spans = gap
    ? [
        { from: start, to: gap.from },
        { from: gap.to, to: end },
      ]
    : [{ from: start, to: end }]
  const shown = end - start - (gap ? gap.to - gap.from : 0)
  const gapLabel = gap && `${lasting(gap.to - gap.from)} without commits`
  const gapWidth = gapLabel ? Math.ceil(textWidth(gapLabel, GAP_LABEL)) + 2 * BREAK_PAD : 0
  const scale = (right - left - gapWidth) / shown
  const stretches = spans.map((span, i) => ({
    ...span,
    x: left + (i > 0 ? (spans[0].to - spans[0].from) * scale + gapWidth : 0),
  }))
  const xOf = (time: number) => {
    const stretch = stretches[gap && time >= gap.to ? 1 : 0]
    return stretch.x + (Math.min(time, stretch.to) - stretch.from) * scale
  }
  const xs = entries.map((entry) => xOf(entry.time))
  const nowX = now === null ? null : xOf(now)

  // Each row's taken stretches, as left and right edges; the first keeps room for "now".
  const rows: number[][] = [nowX === null ? [] : [nowX - 20, nowX + 20]]
  const placed: PlacedTag[] = []
  const tagged = new Map(tags.map((tag) => [tag.sha, tag.name]))
  entries.forEach((entry, i) => {
    const name = entry.sha && tagged.get(entry.sha)
    if (!name) return
    const tagWidth = textWidth(name, DATA) + 8
    const x = Math.min(Math.max(xs[i] - tagWidth / 2, gutter), width - tagWidth)
    for (let row = 0; row < MOST_TAG_ROWS; row++) {
      const taken = (rows[row] ??= [])
      let free = true
      for (let k = 0; k < taken.length; k += 2) free &&= x + tagWidth + 4 < taken[k] || x > taken[k + 1] + 4
      if (!free) continue
      taken.push(x, x + tagWidth)
      placed.push({ name, x, y: row * TAG_ROW + 3, width: tagWidth })
      return
    }
  })

  const top = Math.max(1, rows.filter((row) => row.length > 0).length) * TAG_ROW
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
    // A stretch too short for two times has none.
    ticks: stretches
      .filter(({ from, to }) => (to - from) * scale >= TICK_ROOM)
      .flatMap(({ from, to }) => timeTicks(from, to, (to - from) * scale))
      .map(({ time, label }) => ({ x: xOf(time), label })),
    gap: gap && { x0: xOf(gap.from), x1: xOf(gap.to), label: gapLabel! },
    tags: placed,
    top,
    bottom,
    now: nowX,
  }
}

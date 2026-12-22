import type { Painter } from './picture'
import { textWidth } from './picture'
import { plural } from './plural'

export const HOUR = 3_600_000
export const DAY = 24 * HOUR
export const MAX_RADIUS = 24
export const MIN_RADIUS = 2.5
export const TAG_ROW = 22
// The fewest pixels between two times on the axis.
const TICK_ROOM = 96
// The room around the words a long stretch with no commits is drawn as.
const BREAK_PAD = 12
const DATA = { face: 'data' } as const
export const GAP_LABEL = { ...DATA, size: 11 }

export interface TimeAxis {
  ticks: { x: number; label: string }[]
  // A stretch with no commits, left out of the axis so the rest has room.
  gap: { x0: number; x1: number; label: string } | null
}

export interface PlacedTag {
  name: string
  x: number
  y: number
  width: number
}

// What all but the largest few come to, so one huge commit doesn't shrink the rest to dots.
export function usualMost(lines: number[]): number {
  const sorted = [...lines].sort((a, b) => a - b)
  return Math.max(1, sorted[Math.round((sorted.length - 1) * 0.95)] ?? 1)
}

// A bubble's area is in proportion to its lines. Usual is the radius of the usual
// most, which larger ones pass only where it leaves them room.
export function radiusFinder(lines: number[], usual = MAX_RADIUS): (lines: number) => number {
  const reference = usualMost(lines)
  return (n) => Math.min(MAX_RADIUS, Math.max(MIN_RADIUS, usual * Math.sqrt(n / reference)))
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

// Where the times from start to end go between left and right.
export function timeAxis(
  times: number[],
  start: number,
  end: number,
  left: number,
  right: number,
): TimeAxis & { xOf: (time: number) => number } {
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
  return {
    xOf,
    // A stretch too short for two times has none.
    ticks: stretches
      .filter(({ from, to }) => (to - from) * scale >= TICK_ROOM)
      .flatMap(({ from, to }) => timeTicks(from, to, (to - from) * scale))
      .map(({ time, label }) => ({ x: xOf(time), label })),
    gap: gap && { x0: xOf(gap.from), x1: xOf(gap.to), label: gapLabel! },
  }
}

// Each name over its x, in the first row with room; one with none is left out.
// Taken is what the first row already holds, as left and right edges.
export function placeTags(
  names: { name: string; x: number }[],
  left: number,
  right: number,
  mostRows: number,
  taken: number[] = [],
): { placed: PlacedTag[]; rows: number } {
  const rows: number[][] = [[...taken]]
  const placed: PlacedTag[] = []
  for (const { name, x: at } of names) {
    const width = textWidth(name, DATA) + 8
    const x = Math.min(Math.max(at - width / 2, left), right - width)
    for (let row = 0; row < mostRows; row++) {
      const taken = (rows[row] ??= [])
      let free = true
      for (let k = 0; k < taken.length; k += 2) free &&= x + width + 4 < taken[k] || x > taken[k + 1] + 4
      if (!free) continue
      taken.push(x, x + width)
      placed.push({ name, x, y: row * TAG_ROW + 3, width })
      break
    }
  }
  return { placed, rows: rows.filter((row) => row.length > 0).length }
}

export interface AxisColors {
  grid: string
  muted: string
  outline: string
  folder: string
  name: string
}

export function drawTicks(painter: Painter, { ticks }: TimeAxis, top: number, bottom: number, colors: AxisColors) {
  for (const { x } of ticks) painter.line(x, top, x, bottom, colors.grid)
}

export function drawTags(painter: Painter, tags: PlacedTag[], bottom: number, colors: AxisColors) {
  for (const tag of tags) {
    painter.path(`M${tag.x + tag.width / 2} ${tag.y + 16}V${bottom}`, { stroke: colors.outline, dash: 2 })
    painter.rect(tag.x, tag.y, tag.width, 16, colors.folder, 3)
    painter.text(tag.x + 4, tag.y + 12, tag.name, { ...DATA, color: colors.name })
  }
}

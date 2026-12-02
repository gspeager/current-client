import { cut, type Painter, type Picture } from '../../lib/picture'
import { plural } from '../../lib/plural'
import { readMapColors, type MapColors } from './drawMap'
import type { Lane } from './timelineLanes'
import { AUTHOR_LABEL, GAP_LABEL, type TimelineLayout } from './timelineLayout'

export interface TimelineColors extends MapColors {
  now: string
  outline: string
  grid: string
  rule: string
}

const DATA = { face: 'data' } as const
const FILL_OPACITY = 0.38
// As IdentityBadge.scss has it, which doesn't follow the theme.
const BADGE_INK = '#0a0e16'

// A folder's lane in its folder's colors, an author's in theirs, and every other
// author's in neither.
function laneColors(lane: Lane, colors: TimelineColors): { fill: string; stroke: string } {
  if (lane.author === undefined) return { fill: colors.steps[lane.slot][1], stroke: colors.steps[lane.slot][2] }
  const color = lane.author?.color ?? colors.outline
  return { fill: color, stroke: color }
}

export function readTimelineColors(element: Element): TimelineColors {
  const style = getComputedStyle(element)
  const token = (name: string) => style.getPropertyValue(name).trim()
  return {
    ...readMapColors(element),
    now: token('--on-surface-variant'),
    outline: token('--outline'),
    grid: token('--surface-high'),
    rule: token('--surface-container'),
  }
}

// The lane names and the dates are left out on screen, where they're elements: the
// names are buttons, and the dates stay in view however tall the lanes are.
export function drawTimeline(painter: Painter, layout: TimelineLayout, colors: TimelineColors, labels: boolean) {
  const { width, gutter, top, bottom, entries, xs, bubbles } = layout
  const tones = layout.lanes.map(({ lane }) => laneColors(lane, colors))
  for (const { x, label } of layout.ticks) {
    painter.line(x, top, x, bottom, colors.grid)
    if (labels) painter.text(x, bottom + 18, label, { ...DATA, size: 11, color: colors.muted, align: 'center' })
  }
  // A lane's rule stops for the stretch that's left out.
  const ruled = layout.gap ? [gutter, layout.gap.x0 + 8, layout.gap.x1 - 8, width - 8] : [gutter, width - 8]
  for (const { y } of layout.lanes) {
    for (let i = 0; i < ruled.length; i += 2) painter.line(ruled[i], y, ruled[i + 1], y, colors.rule)
  }
  if (layout.gap) {
    const { x0, x1, label } = layout.gap
    painter.text((x0 + x1) / 2, top + 18, label, { ...GAP_LABEL, color: colors.muted, align: 'center' })
  }

  const committed = entries.filter((entry) => entry.sha !== null).length
  painter.text(12, top + 18, plural(committed, 'commit'), { ...DATA, color: colors.muted })
  entries.forEach((entry, i) => {
    if (entry.sha !== null) painter.rect(xs[i] - 1, top + 8, 2, 12, colors.outline)
  })

  for (const tag of layout.tags) {
    painter.path(`M${tag.x + tag.width / 2} ${tag.y + 16}V${bottom}`, { stroke: colors.outline, dash: 2 })
    painter.rect(tag.x, tag.y, tag.width, 16, colors.folder, 3)
    painter.text(tag.x + 4, tag.y + 12, tag.name, { ...DATA, color: colors.name })
  }

  painter.within(0, 0, FILL_OPACITY, () => {
    for (const bubble of bubbles) {
      if (entries[bubble.entry].sha !== null) {
        painter.circle(bubble.x, bubble.y, bubble.radius, { fill: tones[bubble.lane].fill })
      }
    }
  })
  for (const bubble of bubbles) {
    const dash = entries[bubble.entry].sha === null ? 3 : undefined
    painter.circle(bubble.x, bubble.y, bubble.radius, { stroke: tones[bubble.lane].stroke, dash })
  }

  if (layout.now !== null) {
    painter.line(layout.now, top - 4, layout.now, bottom, colors.now)
    painter.text(layout.now, top - 8, 'now', { ...DATA, size: 11, color: colors.now, align: 'center' })
  }

  if (!labels) return
  layout.lanes.forEach(({ lane, label, y }, i) => {
    if (lane.author === undefined) {
      painter.circle(16, y, 4, { fill: tones[i].fill })
      painter.text(28, y + 4, cut(label, gutter - 36, DATA, 'left'), { ...DATA, color: colors.name })
      return
    }
    painter.circle(20, y, 8, { fill: tones[i].fill })
    if (lane.author)
      painter.text(20, y + 3, lane.author.initials, {
        ...DATA,
        size: 8,
        weight: 600,
        align: 'center',
        color: BADGE_INK,
      })
    painter.text(36, y + 4, cut(label, gutter - 44, AUTHOR_LABEL, 'right'), { ...AUTHOR_LABEL, color: colors.name })
  })
}

export function timelinePicture(layout: TimelineLayout, colors: TimelineColors): Picture {
  return {
    width: layout.width,
    height: layout.height,
    draw: (painter) => {
      painter.rect(0, 0, layout.width, layout.height, colors.ground)
      drawTimeline(painter, layout, colors, true)
    },
  }
}

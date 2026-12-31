import type { CommitInfo, GraphNode, IdentityInfo, RefInfo } from '@current-client-bindings/app'
import { cut, textWidth, type Painter, type Picture } from '../../lib/picture'
import { personColors } from '../../lib/personColor'
import { shortSha } from '../../lib/text'
import { GRAPH_LINE, graphColumn, graphShapes, lanesUsed } from './graphShapes'
import type { RowLaneColors } from './laneOwners'
import { pairUpstreams } from './refPills'

export interface GraphPictureRow {
  // Absent for the working tree's row, whose text says what it holds.
  commit?: CommitInfo
  text?: string
  node?: GraphNode
  colors?: RowLaneColors
  head?: boolean
  dimmed?: boolean
  refs?: RefInfo[]
  identity?: IdentityInfo
  time?: string
}

export interface GraphPictureOptions {
  rows: GraphPictureRow[]
  width: number
  rowHeight: number
  // False leaves out who made each commit.
  names: boolean
  upstreams: Record<string, string>
  currentBranch?: string
  laneColor: (lane: number) => string
  refColor: (ref: RefInfo) => string
  // Resolves a color, which may be a token, to its value.
  color: (color: string) => string
}

interface DrawnOptions extends GraphPictureOptions {
  graph: number
  laneWidth: number
}

const PAD = 12
const GAP = 8
const AUTHOR = 124
const HASH = 64
const TIME = 72
const PILL = 20
const UI = { face: 'ui', size: 13 } as const
const DATA = { face: 'data' } as const
const SMALL = { face: 'ui', size: 10, weight: 800 } as const
// The subject keeps at least this much of its column.
const REFS_SHARE = 0.36
const MOST_REFS = 6

const isBranch = (ref: RefInfo) => ref.kind === 'branch' || ref.kind === 'remote'

// As RefBadge.scss draws them.
function pillColors(ref: RefInfo, currentBranch?: string): { ground: string; border: string; ink: string } {
  if (ref.kind === 'branch' && ref.name === currentBranch)
    return { ground: 'var(--accent-soft)', border: 'var(--accent-mark)', ink: 'var(--accent-text)' }
  if (ref.kind === 'branch') return { ground: 'var(--surface-raised)', border: 'var(--line)', ink: 'var(--ink)' }
  const border = ref.kind === 'remote' ? 'var(--line)' : 'var(--line-strong)'
  return { ground: 'var(--background)', border, ink: 'var(--ink-muted)' }
}

// The commit list as one picture: what's a small SVG and HTML for each row on screen.
export function graphPicture(options: GraphPictureOptions): Picture {
  const { rows, rowHeight } = options
  const lanes = lanesUsed(rows.flatMap((row) => row.node ?? []))
  const { laneWidth, width: onScreen } = graphColumn(lanes)
  const graph = lanes * laneWidth
  // On screen, more lanes than fit are cut off. Here they widen the picture.
  const width = options.width + graph - onScreen
  return {
    width,
    height: rows.length * rowHeight,
    draw: (painter) =>
      rows.forEach((row, i) =>
        painter.within(0, i * rowHeight, row.dimmed ? 0.4 : 1, () =>
          drawRow(painter, row, { ...options, width, graph, laneWidth }),
        ),
      ),
  }
}

function drawRow(painter: Painter, row: GraphPictureRow, options: DrawnOptions) {
  const { width, graph, rowHeight, names, color } = options
  const baseline = rowHeight / 2 + 4
  if (row.node) drawGraph(painter, row, options)
  const right = width - PAD
  const time = right - TIME
  const hash = time - GAP - HASH
  const author = names ? hash - GAP - AUTHOR : hash
  let x = PAD + graph + GAP
  const end = author - GAP
  if (!row.commit) {
    const text = cut(row.text ?? '', end - x, UI, 'right')
    painter.text(x, baseline, text, { ...UI, color: color('var(--ink-muted)') })
    return
  }
  if (row.head) x += drawHead(painter, x, rowHeight, options) + 4
  x = drawRefs(painter, row.refs ?? [], x, x + (end - x) * REFS_SHARE, options)
  const subject = cut(row.commit.subject, end - x, UI, 'right')
  painter.text(x, baseline, subject, { ...UI, color: color('var(--ink)') })
  const quiet = color('var(--ink-muted)')
  if (names) {
    if (row.identity) {
      const { fill, ink } = personColors(row.identity.color)
      painter.circle(author + 10, rowHeight / 2, 10, { fill: color(fill) })
      painter.text(author + 10, rowHeight / 2 + 3.5, row.identity.initials, {
        ...SMALL,
        align: 'center',
        color: color(ink),
      })
    }
    painter.text(author + 26, baseline, cut(row.commit.authorName, AUTHOR - 26, UI, 'right'), { ...UI, color: quiet })
  }
  painter.text(hash, baseline, shortSha(row.commit.sha), { ...DATA, color: color('var(--accent-text)') })
  painter.text(right, baseline, row.time ?? '', { face: 'ui', color: quiet, align: 'right' })
}

function drawGraph(painter: Painter, row: GraphPictureRow, { rowHeight, laneWidth, laneColor, color }: DrawnOptions) {
  const shapes = graphShapes(
    { node: row.node!, rowHeight, laneWidth, colors: row.colors, head: row.head, dashed: !row.commit },
    laneColor,
  )
  painter.within(PAD, 0, 1, () => {
    for (const shape of shapes) {
      if (shape.kind === 'line') {
        painter.line(shape.x1, shape.y1, shape.x2, shape.y2, color(shape.color), GRAPH_LINE)
      } else if (shape.kind === 'path') {
        painter.path(shape.d, { stroke: color(shape.color), width: GRAPH_LINE })
      } else {
        const { x, y, radius, fill, stroke, width = GRAPH_LINE, dash } = shape
        painter.circle(x, y, radius, {
          fill: fill && color(fill),
          stroke: stroke && color(stroke),
          width,
          dash,
        })
      }
    }
  })
}

function drawHead(painter: Painter, x: number, rowHeight: number, { color }: GraphPictureOptions): number {
  const width = textWidth('HEAD', SMALL) + 8
  painter.rect(x, (rowHeight - PILL) / 2 + 1, width, PILL - 2, color('var(--accent)'), 6)
  painter.text(x + 4, rowHeight / 2 + 3.5, 'HEAD', { ...SMALL, color: color('var(--on-accent)') })
  return width
}

// Branches and tags up to an edge, with a count of any there's no room for. Answers
// where they end.
function drawRefs(
  painter: Painter,
  refs: RefInfo[],
  from: number,
  edge: number,
  { rowHeight, upstreams, currentBranch, refColor, color }: GraphPictureOptions,
): number {
  const pills = pairUpstreams(refs, upstreams)
  const top = (rowHeight - PILL) / 2
  const baseline = rowHeight / 2 + 4
  let x = from
  let left = pills.length
  for (const { ref } of pills.slice(0, MOST_REFS)) {
    const branch = isBranch(ref)
    const before = branch ? 17 : 6
    const room = edge - x - before - 8
    const name = cut(ref.name, room, DATA, 'right', 4)
    if (!name) break
    const width = before + textWidth(name, DATA) + 8
    const { ground, border, ink } = pillColors(ref, currentBranch)
    const radius = branch ? PILL / 2 : 6
    painter.rect(x, top, width, PILL, color(border), radius)
    painter.rect(x + 1, top + 1, width - 2, PILL - 2, color(ground), radius - 1)
    if (branch) painter.circle(x + 9, rowHeight / 2, 3, { fill: color(refColor(ref)) })
    painter.text(x + before, baseline, name, { ...DATA, color: color(ink) })
    x += width + 4
    left--
  }
  if (left > 0 && pills.length > 0) {
    const more = `+${left}`
    painter.text(x, baseline, more, { ...DATA, color: color('var(--ink-subtle)') })
    x += textWidth(more, DATA) + 6
  }
  return x === from ? from : x + 2
}

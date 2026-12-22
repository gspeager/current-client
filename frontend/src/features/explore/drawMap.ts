import { cut, TEXT_SIZE, textWidth, type Painter } from '../../lib/picture'
import { HEADER, type MapLayout, type Tile } from './mapLayout'

export interface MapColors {
  ground: string
  folder: string
  name: string
  muted: string
  onFolder: string
  // On step 1, which is too near the ground for onFolder.
  onQuiet: string
  conflict: string
  shared: string
  // Indexed by slot (0 for other folders), then by step - 1.
  steps: string[][]
}

const DATA = { face: 'data' } as const
const PAD = 6
const BADGE = 14
// A tile's name cut to fewer characters than this isn't drawn.
const SHORTEST = 8
// A folder's, which is often one short word.
const SHORTEST_FOLDER = 4

export function readMapColors(element: Element): MapColors {
  const style = getComputedStyle(element)
  const token = (name: string) => style.getPropertyValue(name).trim()
  const steps = (folder: string) => [1, 2, 3, 4].map((step) => token(`--folder-${folder}-${step}`))
  return {
    ground: token('--surface-lowest'),
    folder: token('--surface-container'),
    name: token('--on-surface'),
    muted: token('--on-surface-variant'),
    onFolder: token('--on-folder'),
    onQuiet: token('--on-folder-1'),
    conflict: token('--error'),
    shared: token('--warning'),
    steps: [steps('other'), ...[1, 2, 3, 4, 5, 6, 7, 8].map((slot) => steps(String(slot)))],
  }
}

function drawTile(painter: Painter, tile: Tile, colors: MapColors) {
  const { x0, y0, item } = tile
  const width = tile.x1 - x0
  const height = tile.y1 - y0
  if (width <= 0 || height <= 0) return
  const steps = colors.steps[item.slot]
  const onTile = item.step === 1 ? colors.onQuiet : colors.onFolder
  const deleted = item.status === 'D'
  if (!deleted) painter.rect(x0, y0, width, height, steps[item.step - 1])
  // A changed file is filled quietly, so its outline carries the folder's color.
  if (item.status) painter.frame(x0, y0, width, height, steps[Math.max(1, item.step - 1)], 1)
  if (deleted && width > 6 && height > 6) painter.line(x0, tile.y1, tile.x1, y0, steps[1])
  if (item.status === 'R' && width > 10 && height > 10) {
    painter.frame(x0 + 2, y0 + 2, width - 4, height - 4, onTile, 1)
  }
  if (item.conflict && width > 4 && height > 4) painter.frame(x0, y0, width, height, colors.conflict, 3)
  if (item.worktrees && width > 4 && height > 4) painter.frame(x0, y0, width, height, colors.shared, 2)
  if (height < TEXT_SIZE + 6 || width < 24) return
  const ink = deleted ? colors.muted : onTile
  const mark = `${item.status ?? ''}${item.conflict ? '!' : ''}${item.worktrees ?? ''}`
  const baseline = y0 + TEXT_SIZE + 3
  const room = width - 2 * PAD
  const badge = mark ? BADGE + textWidth(mark.slice(1), DATA) : 0
  if (mark && badge <= room) {
    const left = tile.x1 - PAD / 2 - badge
    painter.rect(left, y0 + 4, badge, BADGE, colors.folder, 2)
    painter.text(left + badge / 2, baseline, mark, { color: colors.name, weight: 600, align: 'center' })
  }
  const name = cut(tile.name, mark ? room - badge - PAD / 2 : room, DATA, 'right', SHORTEST)
  if (name) painter.text(x0 + PAD, baseline, name, { color: ink })
}

export function drawMap(painter: Painter, layout: MapLayout, colors: MapColors) {
  painter.rect(0, 0, layout.width, layout.height, colors.ground)
  for (const folder of layout.folders) {
    if (!folder.header) continue
    painter.rect(folder.x0, folder.y0, folder.x1 - folder.x0, folder.y1 - folder.y0, colors.folder)
    const name = cut(folder.name, folder.x1 - folder.x0 - 2 * PAD, DATA, 'right', SHORTEST_FOLDER)
    if (name) painter.text(folder.x0 + PAD, folder.y0 + HEADER - 6, name, { color: colors.name })
  }
  for (const tile of layout.tiles) drawTile(painter, tile, colors)
}

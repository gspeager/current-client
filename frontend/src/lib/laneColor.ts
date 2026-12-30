import { createContext, useContext, useMemo } from 'react'

const numbered = (palette: string) => [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `var(--lane-${palette}-${n})`)

// Tokens, so each palette follows the dark or light theme.
export const LANE_THEMES = {
  default: ['var(--lane-main)', ...[1, 2, 3, 4, 5, 6, 7].map((n) => `var(--person-${n})`)],
  vivid: numbered('vivid'),
  muted: numbered('muted'),
}

export type LaneThemeName = keyof typeof LANE_THEMES

export const LANE_THEME_NAMES = Object.keys(LANE_THEMES) as LaneThemeName[]

export function toLaneThemeName(value: string | undefined): LaneThemeName {
  return LANE_THEME_NAMES.find((name) => name === value) ?? 'default'
}

export function laneColor(theme: LaneThemeName, lane: number): string {
  const palette = LANE_THEMES[theme]
  return palette[lane % palette.length]
}

const TRUNK_NAMES = new Set(['main', 'master', 'trunk'])
const SLOTS = LANE_THEMES.default.length - 1
// --person-3, close to the accent.
const BLUE_SLOT = 2

// Pairs of branches on adjacent lanes; null is HEAD's.
export type LaneNeighbors = [string, string | null][]

function nameHash(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return hash
}

// Spreads a repository's branches across the colors: each, in name order,
// takes its hashed color unless another color is less used. Stable for a given
// set of names, and a new branch moves few others. Branches drawn side by side
// in the graph get different colors; next to HEAD's, so does the blue one.
export function assignLaneSlots(names: string[], neighbors: LaneNeighbors = []): Map<string, number> {
  const beside = (name: string) => neighbors.flatMap(([a, b]) => (a === name ? [b] : b === name ? [a] : []))
  const uses = new Array<number>(SLOTS).fill(0)
  const slots = new Map<string, number>()
  const drawn = neighbors.flat().filter((n): n is string => n !== null)
  for (const name of [...new Set([...names, ...drawn])].filter((n) => !TRUNK_NAMES.has(n)).sort()) {
    const taken = new Set(beside(name).map((other) => (other === null ? BLUE_SLOT : slots.get(other))))
    const start = nameHash(name) % SLOTS
    const order = Array.from({ length: SLOTS }, (_, i) => (start + i) % SLOTS)
    const free = order.filter((slot) => !taken.has(slot))
    const best = (free.length > 0 ? free : order).reduce((a, b) => (uses[b] < uses[a] ? b : a))
    uses[best]++
    slots.set(name, best)
  }
  return slots
}

// HEAD always uses --accent-mark. The trunk has the palette's first color, which no
// other branch shares.
export function branchColor(
  theme: LaneThemeName,
  name: string,
  isCurrent: boolean,
  slots?: Map<string, number>,
): string {
  if (isCurrent) {
    return 'var(--accent-mark)'
  }
  if (TRUNK_NAMES.has(name)) return laneColor(theme, 0)
  const palette = LANE_THEMES[theme]
  const slot = slots?.get(name) ?? nameHash(name) % (palette.length - 1)
  return palette[1 + (slot % (palette.length - 1))]
}

export const LaneThemeContext = createContext<LaneThemeName>('default')
export const LaneSlotsContext = createContext<Map<string, number> | undefined>(undefined)

export function useLaneColors() {
  const theme = useContext(LaneThemeContext)
  const slots = useContext(LaneSlotsContext)
  return useMemo(
    () => ({
      laneColor: (lane: number) => laneColor(theme, lane),
      branchColor: (name: string, isCurrent: boolean) => branchColor(theme, name, isCurrent, slots),
    }),
    [theme, slots],
  )
}

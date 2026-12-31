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

function nameHash(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  }
  return hash
}

// Gives each branch a color once: kept is what earlier calls gave, and stays.
// The rest, newest first, take the least used one, so branches worked on at the
// same time, which the graph draws side by side, differ. The blue close to
// HEAD's comes last.
export function assignLaneSlots(names: string[], kept: Record<string, number> = {}): Map<string, number> {
  const slots = new Map<string, number>()
  const uses = new Array<number>(SLOTS).fill(0)
  uses[BLUE_SLOT] = 0.5
  const branches = [...new Set(names)].filter((name) => !TRUNK_NAMES.has(name))
  const give = (name: string, slot: number) => {
    uses[slot]++
    slots.set(name, slot)
  }
  for (const name of branches) if (name in kept) give(name, kept[name] % SLOTS)
  for (const name of branches) if (!slots.has(name)) give(name, uses.indexOf(Math.min(...uses)))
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

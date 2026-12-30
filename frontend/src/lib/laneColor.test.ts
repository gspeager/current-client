import { createElement, type ReactNode } from 'react'
import { renderHook } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import {
  LANE_THEMES,
  LaneThemeContext,
  assignLaneSlots,
  branchColor,
  laneColor,
  toLaneThemeName,
  useLaneColors,
} from './laneColor'
import { contrast, themeTokens, tokenOf } from '../test/themeTokens'

describe('laneColor', () => {
  it('wraps around the palette length', () => {
    const palette = LANE_THEMES.default
    expect(laneColor('default', 0)).toBe(palette[0])
    expect(laneColor('default', palette.length)).toBe(palette[0])
    expect(laneColor('default', palette.length + 2)).toBe(palette[2])
  })
})

describe('toLaneThemeName', () => {
  it('keeps a known theme name', () => {
    expect(toLaneThemeName('muted')).toBe('muted')
  })

  it('falls back to default for an unknown or missing name', () => {
    expect(toLaneThemeName('not-a-real-theme')).toBe('default')
    expect(toLaneThemeName(undefined)).toBe('default')
  })
})

describe('branchColor', () => {
  it('uses --accent-mark for the current branch', () => {
    expect(branchColor('default', 'main', true)).toBe('var(--accent-mark)')
  })

  it('maps a name to the same palette color every time', () => {
    const color = branchColor('default', 'feature/x', false)
    expect(branchColor('default', 'feature/x', false)).toBe(color)
    expect(LANE_THEMES.default).toContain(color)
  })
})

describe('assignLaneSlots', () => {
  const names = Array.from({ length: 20 }, (_, i) => `branch-${i}`)

  it('gives branches worked on at the same time different colors', () => {
    const slots = assignLaneSlots(names)
    names.slice(1).forEach((name, i) => expect(slots.get(name), name).not.toBe(slots.get(names[i])))
  })

  it('leaves every branch its color as others come and go', () => {
    const before = assignLaneSlots(names)
    const after = assignLaneSlots(['a-new-one', ...names.slice(3)], Object.fromEntries(before))
    for (const name of names.slice(3)) expect(after.get(name), name).toBe(before.get(name))
    expect(after.get('a-new-one')).toBeDefined()
  })
})

describe('useLaneColors', () => {
  it('colors with the provided theme', () => {
    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(LaneThemeContext.Provider, { value: 'vivid' }, children)
    const { result } = renderHook(() => useLaneColors(), { wrapper })
    expect(result.current.laneColor(0)).toBe(LANE_THEMES.vivid[0])
  })
})

describe('LANE_THEMES', () => {
  const themes = themeTokens()
  const laneTokens = Object.values(LANE_THEMES).flat().map(tokenOf)

  // assignLaneSlots spreads branches across the default palette's slots.
  it('gives every palette the same number of colors', () => {
    for (const palette of Object.values(LANE_THEMES)) expect(palette).toHaveLength(LANE_THEMES.default.length)
  })

  // Each lane color is a token, so each theme must define every one.
  it('uses tokens that both the dark and the light theme define', () => {
    for (const token of laneTokens) {
      expect(themes.dark.has(token), token).toBe(true)
      expect(themes.light.has(token), token).toBe(true)
    }
  })

  // The default lanes are the identity badges' colors, under initials: WCAG AA for small text.
  it('keeps --on-person readable on every default lane color in both themes', () => {
    for (const [theme, tokens] of Object.entries(themes)) {
      for (const token of LANE_THEMES.default.map(tokenOf)) {
        expect(contrast(tokens.get('--on-person')!, tokens.get(token)!), `${theme} ${token}`).toBeGreaterThanOrEqual(
          4.5,
        )
      }
    }
  })
})

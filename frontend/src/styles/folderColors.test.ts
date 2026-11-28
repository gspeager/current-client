import { describe, expect, it } from 'vitest'
import { contrast, themeTokens } from '../test/themeTokens'

const FOLDERS = ['1', '2', '3', '4', '5', '6', '7', '8', 'other']
const stepTokens = (steps: number[]) => FOLDERS.flatMap((folder) => steps.map((step) => `--folder-${folder}-${step}`))
const QUIET_TOKENS = stepTokens([1])
const LOUD_TOKENS = stepTokens([2, 3, 4])
const MAP_GROUNDS = ['--surface', ...['lowest', 'low', 'container'].map((level) => `--surface-${level}`)]
const GROUNDS = [...MAP_GROUNDS, '--surface-high', '--surface-highest']

describe.each(Object.entries(themeTokens()))('folder colors, %s theme', (_theme, tokens) => {
  const value = (token: string) => {
    expect(tokens.has(token), token).toBe(true)
    return tokens.get(token)!
  }

  // WCAG's 3:1 for graphics.
  it('reach 3:1 on every surface from step 2', () => {
    for (const token of LOUD_TOKENS) {
      for (const ground of GROUNDS) {
        expect(contrast(value(token), value(ground)), `${token} on ${ground}`).toBeGreaterThanOrEqual(3)
      }
    }
  })

  // The quiet step, which a gap and a name mark as well.
  it("reach 2:1 on a map's grounds at step 1", () => {
    for (const token of QUIET_TOKENS) {
      for (const ground of MAP_GROUNDS) {
        expect(contrast(value(token), value(ground)), `${token} on ${ground}`).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it.each([
    ['--on-folder', LOUD_TOKENS],
    ['--on-folder-1', QUIET_TOKENS],
  ])('keep %s readable on its steps', (ink, steps) => {
    for (const token of steps) expect(contrast(value(ink), value(token)), token).toBeGreaterThanOrEqual(4.5)
  })

  it('differ by 1.35:1 or more between two steps side by side', () => {
    for (const folder of FOLDERS) {
      for (const step of [1, 2, 3]) {
        const [near, far] = [step, step + 1].map((s) => value(`--folder-${folder}-${s}`))
        expect(contrast(near, far), `${folder}, steps ${step} and ${step + 1}`).toBeGreaterThanOrEqual(1.35)
      }
    }
  })

  it('move away from the canvas with each step', () => {
    for (const folder of FOLDERS) {
      const ratios = [1, 2, 3, 4].map((step) => contrast(value(`--folder-${folder}-${step}`), value('--surface')))
      expect(ratios, folder).toEqual([...ratios].sort((a, b) => a - b))
    }
  })

  it('are never a lane color', () => {
    const lanes = [...tokens].filter(([token]) => /^--(branch|lane)-/.test(token)).map(([, color]) => color)
    for (const token of [...QUIET_TOKENS, ...LOUD_TOKENS]) expect(lanes, token).not.toContain(value(token))
  })
})

import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { themeTokens } from '../test/themeTokens'
import { PERSON_COLORS } from './personColor'

it("matches core/identity's default colors and the dark theme's tokens", () => {
  const go = readFileSync('../core/identity/identity.go', 'utf8')
  const defaults = /defaultColors = .*\{(.*)\}/.exec(go)![1]
  expect(defaults.match(/#[0-9a-f]{6}/g)).toEqual(PERSON_COLORS)
  const { dark } = themeTokens()
  expect(PERSON_COLORS.map((_, i) => dark.get(`--person-${i + 1}`))).toEqual(PERSON_COLORS)
})

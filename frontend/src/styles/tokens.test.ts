import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

const src = resolve('src')
const sources = readdirSync(src, { recursive: true, encoding: 'utf8' })
  .filter((file) => /\.(scss|tsx?)$/.test(file) && !/\.test\./.test(file))
  .map((file) => ({ file, text: readFileSync(join(src, file), 'utf8') }))

describe('design tokens', () => {
  // A browser drops a declaration with an undefined token, and nothing else says so.
  it('are all defined where they are used', () => {
    const defined = new Set(
      sources.flatMap(({ text }) => [...text.matchAll(/(--[a-z][\w-]*)'?\]?:/g)].map((m) => m[1])),
    )
    const missing = sources.flatMap(({ file, text }) =>
      [...text.matchAll(/(?:var\(|token\(')(--[a-z][\w-]*\w)(?=[),'])/g)]
        .map((m) => m[1])
        .filter((name) => !defined.has(name))
        .map((name) => `${name} in ${file}`),
    )
    expect(missing).toEqual([])
  })
})

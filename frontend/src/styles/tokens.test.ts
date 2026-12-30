import { readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { commitRowHeight, fileRowHeight } from '../lib/density'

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

  it('keep the type to six sizes, in the guide too', () => {
    const guide = ['base.css', 'docs.css'].map((file) => readFileSync(resolve('../guide/pages', file), 'utf8'))
    const styles = sources.filter(({ file }) => file.endsWith('.scss')).map(({ text }) => text)
    const sizes = [...styles, ...guide].flatMap((text) =>
      [...text.matchAll(/(?:(?:font|--[\w-]+): \d+ (?=\S+\/)|font-size: )([\d.]+)px/g)].map((m) => Number(m[1])),
    )
    expect([...new Set(sizes)].sort((a, b) => a - b)).toEqual([11, 12, 13, 15, 18, 34])
  })

  // The lists that place their own rows count on these.
  it('give rows the height the lists use', () => {
    const height = (token: string) => {
      const spacing = readFileSync(join(src, 'styles/tokens/_spacing.scss'), 'utf8')
      return Number(new RegExp(`${token}: (\\d+)px`).exec(spacing)?.[1])
    }
    expect(height('--row-commit')).toBe(commitRowHeight('comfortable'))
    expect(height('--row-file')).toBe(fileRowHeight('comfortable'))
    expect(height('--row-file-compact')).toBe(fileRowHeight('compact'))
  })
})

import { FileVersionInfo } from '@current-client-bindings/app'
import { MAX_RADIUS, MIN_RADIUS } from '../../lib/timeAxis'
import { bubbleAt, layoutFileTimeline } from './fileTimelineLayout'

const version = (day: number, fields: Partial<FileVersionInfo> = {}) =>
  new FileVersionInfo({
    sha: `sha${day}`,
    date: new Date(2026, 0, day).toISOString(),
    path: 'a.ts',
    counted: true,
    added: 1,
    ...fields,
  })
const by = (layout: ReturnType<typeof layoutFileTimeline>, index: number) =>
  layout.bubbles.find((bubble) => bubble.index === index)!

describe('layoutFileTimeline', () => {
  it('places a lone version in the middle, at the size of any other', () => {
    const layout = layoutFileTimeline([version(5)], [{ name: 'v9', date: new Date(2026, 5, 1).toISOString() }], 800)
    expect(by(layout, 0)).toMatchObject({ x: 400, radius: MAX_RADIUS })
    expect(layout.gap).toBeNull()
    expect(layout.tags).toEqual([])
  })

  it('keeps small commits readable beside one very large one', () => {
    const versions = Array.from({ length: 30 }, (_, i) => version(30 - i, { added: i === 10 ? 50_000 : 10 }))
    const layout = layoutFileTimeline(versions, [], 1000)
    expect(by(layout, 10).radius).toBe(MAX_RADIUS)
    expect(by(layout, 3).radius).toBeGreaterThan(MAX_RADIUS / 2)
  })

  it('draws thousands of versions small, and the largest of them larger', () => {
    const versions = Array.from({ length: 3000 }, (_, i) => version(-i, { added: i === 10 ? 50_000 : 10 }))
    const layout = layoutFileTimeline(versions, [], 1000)
    expect(by(layout, 3).radius).toBeLessThan(8)
    expect(by(layout, 10).radius).toBe(MAX_RADIUS)
  })

  it('gives a binary version and one not counted a dot, and no bars', () => {
    const versions = [version(3, { added: 0, binary: true }), version(2, { added: 0, counted: false }), version(1)]
    const layout = layoutFileTimeline(versions, [], 800)
    expect([0, 1].map((i) => by(layout, i).radius)).toEqual([MIN_RADIUS, MIN_RADIUS])
    expect(layout.bars[0]).toMatchObject({ added: 0, removed: 0 })
  })

  it('marks where the name changed, and names it before a tag that would cover it', () => {
    const layout = layoutFileTimeline(
      [version(9), version(5, { oldPath: 'old.ts' }), version(1)],
      [
        { name: 'v1.0.0', date: new Date(2026, 0, 5).toISOString() },
        { name: 'v2.0.0', date: new Date(2026, 0, 8).toISOString() },
      ],
      800,
    )
    expect(layout.renames).toEqual([{ x: by(layout, 1).x, name: expect.objectContaining({ name: 'was old.ts' }) }])
    expect(layout.tags.map((tag) => tag.name)).toEqual(['v2.0.0'])
  })

  it('finds the smaller of two bubbles at one place', () => {
    const layout = layoutFileTimeline([version(5, { added: 500 }), version(5, { added: 1 }), version(1)], [], 800)
    const { x, y } = by(layout, 1)
    expect(bubbleAt(layout, x, y)).toBe(1)
    expect(bubbleAt(layout, x + MAX_RADIUS - 2, y)).toBe(0)
    expect(bubbleAt(layout, x, y + 60)).toBeNull()
  })
})

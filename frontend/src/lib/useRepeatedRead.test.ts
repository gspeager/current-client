import { act, renderHook } from '@testing-library/react'
import { useRepeatedRead } from './useRepeatedRead'

describe('useRepeatedRead', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('drops a read under way when its key changes, and reads on for the new one alone', async () => {
    const reads: { key: string; wanted: () => boolean; finish: () => void }[] = []
    const { rerender } = renderHook(
      ({ key }) =>
        useRepeatedRead((wanted) => new Promise((finish) => reads.push({ key, wanted, finish })), {
          key,
          soonest: 5_000,
          wait: 300,
        }),
      { initialProps: { key: 'a' } },
    )
    await act(() => vi.advanceTimersByTimeAsync(299))
    expect(reads).toHaveLength(0)
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(reads.map((read) => read.key)).toEqual(['a'])

    rerender({ key: 'b' })
    expect(reads[0].wanted()).toBe(false)
    reads[0].finish()
    await act(() => vi.advanceTimersByTimeAsync(300))
    expect(reads.map((read) => read.key)).toEqual(['a', 'b'])
    expect(reads[1].wanted()).toBe(true)

    // Only the new key's read goes on to another.
    await act(() => vi.advanceTimersByTimeAsync(20_000))
    expect(reads).toHaveLength(2)
    reads[1].finish()
    await act(() => vi.advanceTimersByTimeAsync(30_000))
    expect(reads.map((read) => read.key)).toEqual(['a', 'b', 'b'])
  })

  it('lets a read finish when its version changes, then reads once more at once', async () => {
    const reads: { wanted: () => boolean; finish: () => void }[] = []
    const { rerender } = renderHook(
      ({ version }) =>
        useRepeatedRead((wanted) => new Promise((finish) => reads.push({ wanted, finish })), {
          key: 'a',
          soonest: 5_000,
          version,
        }),
      { initialProps: { version: 0 } },
    )
    for (const version of [1, 2, 3]) rerender({ version })
    await act(() => vi.advanceTimersByTimeAsync(60_000))
    expect(reads).toHaveLength(1)
    expect(reads[0].wanted()).toBe(true)
    reads[0].finish()
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(reads).toHaveLength(2)

    reads[1].finish()
    await act(() => vi.advanceTimersByTimeAsync(1_000))
    expect(reads).toHaveLength(2)
    rerender({ version: 4 })
    await act(() => vi.advanceTimersByTimeAsync(1))
    expect(reads).toHaveLength(3)
  })
})

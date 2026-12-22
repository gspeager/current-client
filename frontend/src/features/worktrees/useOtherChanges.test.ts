import { act, renderHook } from '@testing-library/react'
import { WorktreeService } from '@current-client-bindings/app'
import { REPO } from '../../test/factories'
import { useOtherChanges } from './useOtherChanges'

const other = (changed: number) => ({ path: '/work/fix', branch: 'fix', head: 'abc', changed })
const after = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

it('picks up a change made in another worktree, only while it is on', async () => {
  const read = vi.mocked(WorktreeService.OtherChanges).mockResolvedValue([])
  const { result, rerender } = renderHook(({ on }) => useOtherChanges(REPO, on, 0), { initialProps: { on: true } })
  await after(300)
  expect(result.current).toEqual([])
  read.mockResolvedValue([other(1)])
  await after(5_000)
  expect(result.current).toEqual([other(1)])

  // A read that fails says nothing about what changed.
  read.mockRejectedValue(new Error('no'))
  await after(5_000)
  expect(result.current).toEqual([other(1)])

  rerender({ on: false })
  const reads = read.mock.calls.length
  await after(60_000)
  expect(read).toHaveBeenCalledTimes(reads)
  read.mockResolvedValue([other(2)])
  rerender({ on: true })
  await after(300)
  expect(result.current).toEqual([other(2)])
})

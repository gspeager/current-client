import { act, renderHook } from '@testing-library/react'
import { HostService } from '@current-client-bindings/app'
import { REPO } from '../test/factories'
import { useHostRefresh } from './useHostRefresh'

const unreachable = () =>
  Object.assign(new Error("Can't reach github.com: its address was not found."), {
    cause: { Host: 'github.com', Reason: 'its address was not found' },
  })
const rejected = () =>
  Object.assign(new Error('The token for github.com was rejected.'), { cause: { Host: 'github.com', Status: 401 } })

const refresh = vi.mocked(HostService.Refresh)
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))

// Fetched once a refresh succeeds, as the lists' own fetchedAt is.
function renderRefresh() {
  let fetched = false
  const onRefreshed = vi.fn(() => {
    fetched = true
  })
  return { onRefreshed, ...renderHook(() => useHostRefresh(REPO, !fetched, onRefreshed)) }
}

beforeEach(() => {
  vi.useFakeTimers()
  refresh.mockReset()
})
afterEach(() => vi.useRealTimers())

describe('useHostRefresh', () => {
  it('tries the first load again until the host can be reached, then stops', async () => {
    refresh.mockRejectedValueOnce(unreachable()).mockRejectedValueOnce(unreachable()).mockResolvedValue()
    const { result, onRefreshed } = renderRefresh()
    await wait(0)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(result.current.refreshError).toContain('Trying again')

    await wait(5_000)
    expect(refresh).toHaveBeenCalledTimes(2)
    await wait(10_000)
    expect(refresh).toHaveBeenCalledTimes(3)
    expect(onRefreshed).toHaveBeenCalledTimes(1)
    expect(result.current.refreshError).toBeNull()

    await wait(60_000)
    expect(refresh).toHaveBeenCalledTimes(3)
  })

  it('leaves an answer it can do nothing about alone', async () => {
    refresh.mockRejectedValue(rejected())
    const { result } = renderRefresh()
    await wait(60_000)
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(result.current.refreshError).toBe('The token for github.com was rejected.')
  })
})

import { act, renderHook } from '@testing-library/react'
import { HistoryService, type CommitInfo } from '@current-client-bindings/app'
import { useCommitHistory } from './useCommitHistory'
import { REPO } from '../../test/factories'

it('loads each page once, however often more is asked for before a render', async () => {
  const total = 450
  const pending: (() => void)[] = []
  vi.mocked(HistoryService.GetHistory).mockImplementation(((_repo: string, limit: number, skip: number) => {
    const page = Array.from({ length: Math.min(limit, total - skip) }, (_, i) => ({ sha: `${skip + i}` }) as CommitInfo)
    return new Promise((resolve) => pending.push(() => resolve(page)))
  }) as unknown as typeof HistoryService.GetHistory)
  const { result } = renderHook(() => useCommitHistory(REPO))
  await act(async () => pending[0]())
  expect(result.current.commits).toHaveLength(200)

  act(() => {
    result.current.loadMore()
    result.current.loadMore()
  })
  await act(async () => {
    // Each time a page has come, and isn't drawn yet.
    for (let page = 1; page < 5; page++) {
      pending[page]?.()
      for (let i = 0; i < 10; i++) await Promise.resolve()
      result.current.loadMore()
    }
  })
  expect(result.current.commits.map((c) => c.sha)).toEqual(Array.from({ length: total }, (_, i) => `${i}`))
  expect(result.current.done).toBe(true)
  expect(pending).toHaveLength(3)
})

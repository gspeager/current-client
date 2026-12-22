import { useEffect, useState } from 'react'
import { act, renderHook } from '@testing-library/react'
import { HistoryService, type CommitInfo } from '@current-client-bindings/app'
import { EMPTY_HISTORY_FILTER, useCommitHistory } from './useCommitHistory'
import { REPO } from '../../test/factories'

const pageOf = (name: string, count: number, skip = 0) =>
  Array.from({ length: count }, (_, i) => ({ sha: `${name}${skip + i}` }) as CommitInfo)

it('starts again when the filter changes, after the last page or during one', async () => {
  const pending = new Map<string, (page: CommitInfo[]) => void>()
  vi.mocked(HistoryService.GetHistory).mockImplementation(
    ((_repo, _limit, skip, { author }) =>
      new Promise((resolve) => pending.set(`${author}${skip}`, resolve))) as typeof HistoryService.GetHistory,
  )
  const by = (author: string) => ({ ...EMPTY_HISTORY_FILTER, author })
  const { result, rerender } = renderHook(({ filter }) => useCommitHistory(REPO, filter), {
    initialProps: { filter: by('a') },
  })
  await act(async () => pending.get('a0')!(pageOf('a', 1)))
  expect(result.current.done).toBe(true)

  rerender({ filter: by('b') })
  rerender({ filter: by('c') })
  await act(async () => pending.get('b0')!(pageOf('b', 200)))
  act(() => result.current.loadMore())
  await act(async () => pending.get('c0')!(pageOf('c', 200)))
  expect(result.current.commits).toHaveLength(200)
  act(() => result.current.loadMore())
  expect([...pending.keys()]).toEqual(['a0', 'b0', 'c0', 'c200'])
  expect(HistoryService.GetHistory).toHaveBeenCalledTimes(4)
  await act(async () => pending.get('c200')!(pageOf('c', 1, 200)))
  expect(result.current.commits.map((c) => c.sha)).toEqual(pageOf('c', 201).map((c) => c.sha))
})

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

// React draws a page that comes during an event ahead of a list cleared before
// it, and drew it again without end while the page was added to the old list.
it('settles when a page comes before the cleared list is drawn', async () => {
  vi.spyOn(window, 'event', 'get').mockImplementation(() => new KeyboardEvent('keydown'))
  vi.mocked(HistoryService.GetHistory).mockImplementation(((_repo, _limit, _skip, { author }) => {
    // The slow machine this was seen on.
    const until = performance.now() + (author ? 10 : 0)
    while (performance.now() < until);
    return Promise.resolve(pageOf(author, 1))
  }) as typeof HistoryService.GetHistory)
  let reads = 0
  const { result } = renderHook(() => {
    const [author, setAuthor] = useState('')
    const history = useCommitHistory(REPO, { ...EMPTY_HISTORY_FILTER, author })
    const [, setRead] = useState<CommitInfo[]>([])
    useEffect(() => {
      if (++reads < 50) void Promise.resolve(history.commits).then(setRead)
    }, [history.commits])
    return { ...history, setAuthor }
  })
  await vi.waitFor(() => expect(result.current.commits).toHaveLength(1))
  reads = 0
  // On its own, since act() draws everything at once.
  setTimeout(() => result.current.setAuthor('ada'))
  await vi.waitFor(() => expect(result.current.commits.map((c) => c.sha)).toEqual(['ada0']))
  expect(reads).toBeLessThan(10)
})

import { useEffect, useRef, useState } from 'react'
import { useEventCallback } from 'usehooks-ts'
import { HistoryService, type CommitInfo, type HistoryFilterInfo } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'

export const EMPTY_HISTORY_FILTER: HistoryFilterInfo = {
  ref: '',
  since: '',
  until: '',
  author: '',
  type: '',
  firstParent: false,
}

const PAGE_SIZE = 200

// initialLoadThrough enlarges the first page so a deep search match and everything above it load together.
export function useCommitHistory(
  repoPath: string,
  filter: HistoryFilterInfo = EMPTY_HISTORY_FILTER,
  initialLoadThrough?: number | null,
) {
  const [commits, setCommits] = useState<CommitInfo[]>([])
  const [loading, setLoading] = useState(false)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Pages requested before the latest repo/filter change are discarded.
  const generation = useRef(0)
  // Known at once, where the state waits for a render: a page asked for in between
  // would load the same commits again, and one that came would be added to a list
  // that was just cleared.
  const settled = useRef(true)
  const ended = useRef(false)
  const loaded = useRef<CommitInfo[]>([])

  const fetchPage = (limit: number) => {
    const requested = generation.current
    settled.current = false
    setLoading(true)
    HistoryService.GetHistory(repoPath, limit, loaded.current.length, filter)
      .then((page) => {
        if (requested !== generation.current) return
        loaded.current = [...loaded.current, ...page]
        setCommits(loaded.current)
        if (page.length < limit) {
          ended.current = true
          setDone(true)
        }
      })
      .catch((err: unknown) => {
        if (requested === generation.current) setError(errorMessage(err))
      })
      .finally(() => {
        if (requested !== generation.current) return
        settled.current = true
        setLoading(false)
      })
  }

  const loadMore = useEventCallback(() => {
    if (!settled.current || ended.current) return
    fetchPage(PAGE_SIZE)
  })

  // Loads every commit down to a row a jump has asked for.
  const loadThrough = useEventCallback((row: number) => {
    if (!settled.current || ended.current || row < loaded.current.length) return
    fetchPage(row - loaded.current.length + PAGE_SIZE)
  })

  const restart = useEventCallback(() => {
    generation.current++
    ended.current = false
    loaded.current = []
    setCommits(loaded.current)
    setDone(false)
    setError(null)
    fetchPage(initialLoadThrough ? initialLoadThrough + 50 : PAGE_SIZE)
  })
  const { ref, since, until, author, type, firstParent } = filter
  useEffect(restart, [restart, repoPath, ref, since, until, author, type, firstParent])

  return { commits, loading, done, error, loadMore, loadThrough }
}

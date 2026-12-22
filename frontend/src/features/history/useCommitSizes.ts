import { useEffect, useReducer } from 'react'
import { HistoryService, type CommitSizeInfo } from '@current-client-bindings/app'
import { useStableValue } from '../../lib/useStableValue'

const DEBOUNCE_MS = 150

// Kept while the app runs, since a commit's size never changes. null has none to show.
const known = new Map<string, CommitSizeInfo | null>()
const keyOf = (repoPath: string, sha: string) => `${repoPath}\0${sha}`

// Sizes of the commits on screen, read together once scrolling pauses.
export function useCommitSizes(repoPath: string, shas: string[]) {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const shown = useStableValue(shas)

  useEffect(() => {
    const batch = shown.filter((sha) => !known.has(keyOf(repoPath, sha)))
    if (batch.length === 0) return
    let reading: ReturnType<typeof HistoryService.GetCommitSizes> | undefined
    const timer = window.setTimeout(() => {
      reading = HistoryService.GetCommitSizes(repoPath, batch)
      reading.then(
        (sizes) => {
          batch.forEach((sha) => known.set(keyOf(repoPath, sha), sizes?.[sha] ?? null))
          redraw()
        },
        () => undefined,
      )
    }, DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      reading?.cancel?.()
    }
  }, [repoPath, shown])

  return (sha: string) => known.get(keyOf(repoPath, sha)) ?? null
}

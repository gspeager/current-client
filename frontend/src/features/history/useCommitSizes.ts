import { useEffect, useReducer } from 'react'
import { HistoryService, type CommitInfo, type CommitSizeInfo } from '@current-client-bindings/app'
import { useStableValue } from '../../lib/useStableValue'

const DEBOUNCE_MS = 150

// Kept while the app runs. By the parents too, since a shallow clone has none at its
// edge until it's deepened. null has none to show.
const known = new Map<string, CommitSizeInfo | null>()
type Sized = Pick<CommitInfo, 'sha' | 'parentShas'>
const keyOf = (repoPath: string, { sha, parentShas }: Sized) => [repoPath, sha, ...parentShas].join('\0')

// Sizes of the commits on screen, read together once scrolling pauses.
export function useCommitSizes(repoPath: string, commits: Sized[]) {
  const [, redraw] = useReducer((n: number) => n + 1, 0)
  const shown = useStableValue(commits.map(({ sha, parentShas }) => ({ sha, parentShas })))

  useEffect(() => {
    const batch = shown.filter((commit) => !known.has(keyOf(repoPath, commit)))
    if (batch.length === 0) return
    let reading: ReturnType<typeof HistoryService.GetCommitSizes> | undefined
    const timer = window.setTimeout(() => {
      reading = HistoryService.GetCommitSizes(
        repoPath,
        batch.map((commit) => commit.sha),
      )
      reading.then(
        (sizes) => {
          batch.forEach((commit) => known.set(keyOf(repoPath, commit), sizes?.[commit.sha] ?? null))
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

  return (commit: Sized) => known.get(keyOf(repoPath, commit)) ?? null
}

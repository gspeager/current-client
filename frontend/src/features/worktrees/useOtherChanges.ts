import { WorktreeService, type WorktreeChanges } from '@current-client-bindings/app'
import { usePerRepository } from '../../lib/usePerRepository'
import { useRepeatedRead } from '../../lib/useRepeatedRead'
import { useStableValue } from '../../lib/useStableValue'

const NONE: WorktreeChanges[] = []

// The other worktrees with uncommitted changes, read while on.
export function useOtherChanges(repoPath: string | null, on: boolean, refreshKey: unknown) {
  const [others, setOthers] = usePerRepository(repoPath, NONE)
  useRepeatedRead(
    async (wanted) => {
      const next = await WorktreeService.OtherChanges(repoPath!).catch(() => null)
      if (next && wanted()) setOthers(next)
    },
    { key: JSON.stringify([repoPath, refreshKey]), on: on && !!repoPath, soonest: 5_000, wait: 300 },
  )
  return useStableValue(others)
}

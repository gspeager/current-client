import { useEffect, useMemo } from 'react'
import type { BranchInfo } from '@current-client-bindings/app'
import { assignLaneSlots } from './laneColor'

const keyFor = (repoPath: string) => `lane-colors:${repoPath}`

function savedSlots(repoPath: string): Record<string, number> {
  try {
    return (JSON.parse(window.localStorage.getItem(keyFor(repoPath)) ?? '{}') as Record<string, number>) ?? {}
  } catch {
    return {}
  }
}

// A color for each of a repository's branches, the same in every view and
// each time it is opened.
export function useLaneSlots(repoPath: string, branches: BranchInfo[] | null | undefined): Map<string, number> {
  const slots = useMemo(() => {
    const newestFirst = [...(branches ?? [])].sort(
      (a, b) =>
        String(b.lastCommitDate ?? '').localeCompare(String(a.lastCommitDate ?? '')) || (a.name < b.name ? -1 : 1),
    )
    return assignLaneSlots(
      newestFirst.map((b) => b.name),
      savedSlots(repoPath),
    )
  }, [repoPath, branches])
  useEffect(() => {
    if (slots.size === 0) return
    window.localStorage.setItem(
      keyFor(repoPath),
      JSON.stringify({ ...savedSlots(repoPath), ...Object.fromEntries(slots) }),
    )
  }, [repoPath, slots])
  return slots
}

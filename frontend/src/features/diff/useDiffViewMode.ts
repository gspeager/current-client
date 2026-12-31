import { useSyncExternalStore } from 'react'
import type { DiffViewMode } from './DiffViewModeToggle'

const KEY = 'diff-view-mode'
const listeners = new Set<() => void>()

const chosen = (): DiffViewMode | null => {
  const saved = window.localStorage.getItem(KEY)
  return saved === 'split' || saved === 'unified' ? saved : null
}

// One layout for every diff, remembered once chosen; until then each view has its own.
export function useDiffViewMode(otherwise: DiffViewMode): [DiffViewMode, (mode: DiffViewMode) => void] {
  const mode = useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }, chosen)
  return [
    mode ?? otherwise,
    (next) => {
      window.localStorage.setItem(KEY, next)
      for (const listener of listeners) listener()
    },
  ]
}

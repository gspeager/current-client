import { useSyncExternalStore } from 'react'

interface CommitState {
  committing: boolean
  error: string | null
}

const IDLE: CommitState = { committing: false, error: null }

// By repository, outside the composer: a hook that moves a ref remounts it while
// the commit is still running, and the outcome has to reach the new one.
const states = new Map<string, CommitState>()
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const stateOf = (repoPath: string) => states.get(repoPath) ?? IDLE

function update(repoPath: string, patch: Partial<CommitState>) {
  states.set(repoPath, { ...stateOf(repoPath), ...patch })
  listeners.forEach((listener) => listener())
}

// run does nothing while the repository already has a commit running.
export function useCommitting(repoPath: string) {
  const { committing, error } = useSyncExternalStore(subscribe, () => stateOf(repoPath))
  const setError = (message: string | null) => update(repoPath, { error: message })
  const run = (commit: () => Promise<unknown>) => {
    if (stateOf(repoPath).committing) return
    update(repoPath, { committing: true, error: null })
    void commit().finally(() => update(repoPath, { committing: false }))
  }
  return { committing, error, setError, run }
}

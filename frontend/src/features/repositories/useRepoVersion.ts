import { useRef, useState } from 'react'

// The watcher reports an action's own ref changes shortly after the action
// refreshed everything, so one this soon after needs no second refresh.
const SETTLE_MS = 1000

export function useRepoVersion() {
  const [repoVersion, setRepoVersion] = useState(0)
  const lastBump = useRef(-Infinity)

  // For a change the app didn't make itself, so one right after it counts too.
  const refreshRepoVersion = () => setRepoVersion((v) => v + 1)
  const bumpRepoVersion = () => {
    lastBump.current = Date.now()
    refreshRepoVersion()
  }
  const justBumped = () => Date.now() - lastBump.current < SETTLE_MS

  return { repoVersion, bumpRepoVersion, refreshRepoVersion, justBumped }
}

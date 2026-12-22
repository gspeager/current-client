import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useEventCallback } from 'usehooks-ts'

const SOONEST = 2_000
const LATEST = 30_000

// Longer where reading takes longer, so a large repository isn't read all the time.
export const nextRead = (took: number, soonest = SOONEST) => Math.min(LATEST, Math.max(soonest, took * 10))

const onVisibility = (changed: () => void) => {
  document.addEventListener('visibilitychange', changed)
  return () => document.removeEventListener('visibilitychange', changed)
}

interface RepeatedRead {
  // Starts over, dropping a read under way, when this changes.
  key: string
  on?: boolean
  soonest?: number
  // Before the first read, for one that other work goes ahead of.
  wait?: number
  // Reads again when this changes, once a read under way has finished.
  version?: unknown
}

// Calls read again and again while it's on and the window is in view, for files
// that aren't watched: watching takes a file descriptor for each on macOS, and two
// large worktrees use them up. read is given whether its answer is still wanted.
export function useRepeatedRead(
  read: (wanted: () => boolean) => Promise<void>,
  { key, on = true, soonest, wait = 0, version }: RepeatedRead,
) {
  const visible = useSyncExternalStore(onVisibility, () => document.visibilityState === 'visible')
  const latest = useEventCallback(read)
  const readNow = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (!visible || !on) return
    let current = true
    let timer: ReturnType<typeof setTimeout>
    let reading = false
    let stale = false
    const again = async () => {
      const started = performance.now()
      reading = true
      stale = false
      await latest(() => current)
      reading = false
      if (current) timer = setTimeout(() => void again(), stale ? 0 : nextRead(performance.now() - started, soonest))
    }
    readNow.current = () => {
      stale = true
      if (reading) return
      clearTimeout(timer)
      timer = setTimeout(() => void again())
    }
    if (wait) timer = setTimeout(() => void again(), wait)
    else void again()
    return () => {
      current = false
      readNow.current = null
      clearTimeout(timer)
    }
  }, [key, visible, on, soonest, wait, latest])

  const seen = useRef(version)
  useEffect(() => {
    if (seen.current === version) return
    seen.current = version
    readNow.current?.()
  }, [version])
}

import { useEffect, useState } from 'react'

const SHOW_AFTER_MS = 300

// True once running has lasted long enough to show, so a quick action doesn't
// flicker. Something that was running before the component mounted shows at once.
export function useStillRunning(running: boolean) {
  const [still, setStill] = useState(running)
  useEffect(() => {
    if (!running) return
    const timer = setTimeout(() => setStill(true), SHOW_AFTER_MS)
    return () => {
      clearTimeout(timer)
      setStill(false)
    }
  }, [running])
  return running && still
}

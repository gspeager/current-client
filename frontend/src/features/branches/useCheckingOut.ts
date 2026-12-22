import { useRef, useState } from 'react'
import { useStillRunning } from '../../lib/useStillRunning'

// The row a checkout was started from, while it runs. A second one is dropped, as
// Git would refuse it.
export function useCheckingOut() {
  const [row, setRow] = useState<string | null>(null)
  const running = useRef(false)
  const still = useStillRunning(row !== null)

  const track = (startedFrom: string, checkout: () => Promise<unknown>) => {
    if (running.current) return
    running.current = true
    setRow(startedFrom)
    void checkout().finally(() => {
      running.current = false
      setRow(null)
    })
  }

  return { checkingOut: still ? row : null, track }
}

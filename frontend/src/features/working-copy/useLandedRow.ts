import { useEffect, useRef, useState } from 'react'
import { ARRIVED_MS } from '../../lib/arrived'
import { useCurrentClientRoot } from '../../lib/currentClientRoot'
import type { MovedFile } from './useWorkingTreeActions'

// The moved file for a moment once the files are read again, if it's now in the
// section it moved to.
export function useLandedRow<File extends { path: string; origPath: string }>(
  moved: MovedFile | null,
  files: File[] | null,
  sections: Record<MovedFile['section'], File[]>,
): MovedFile | null {
  const { active } = useCurrentClientRoot()
  const [landed, setLanded] = useState<MovedFile | null>(null)
  const seen = useRef<MovedFile | null>(null)
  const before = useRef<{ files: File[] | null } | null>(null)

  useEffect(() => {
    // Hidden, the view gets no new files, and coming back to it isn't a move.
    if (!active) {
      seen.current = moved
      before.current = null
      return
    }
    if (seen.current !== moved) {
      seen.current = moved
      before.current = moved && { files }
      setLanded(null)
      return
    }
    if (!moved || !before.current || before.current.files === files) return
    before.current = null
    // Half of a rename lands on the row of both.
    const row = sections[moved.section].find((file) => file.path === moved.path || file.origPath === moved.path)
    if (row) setLanded({ ...moved, path: row.path })
  }, [active, moved, files, sections])

  useEffect(() => {
    if (!landed) return
    const timeout = setTimeout(() => setLanded(null), ARRIVED_MS)
    return () => clearTimeout(timeout)
  }, [landed])

  return landed
}

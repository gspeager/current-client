import { useEffect, useRef, useState } from 'react'
import { ARRIVED_MS } from '../../lib/arrived'
import type { MovedFile } from './useWorkingTreeActions'

// The moved file for a moment once the files are read again, if it's now in the
// section it moved to.
export function useLandedRow<File extends { path: string }>(
  moved: MovedFile | null,
  files: File[] | null,
  sections: Record<MovedFile['section'], File[]>,
): MovedFile | null {
  const [landed, setLanded] = useState<MovedFile | null>(null)
  const seen = useRef<MovedFile | null>(null)
  const before = useRef<{ files: File[] | null } | null>(null)

  useEffect(() => {
    if (seen.current !== moved) {
      seen.current = moved
      before.current = moved && { files }
      setLanded(null)
      return
    }
    if (!moved || !before.current || before.current.files === files) return
    before.current = null
    if (sections[moved.section].some((file) => file.path === moved.path)) setLanded(moved)
  }, [moved, files, sections])

  useEffect(() => {
    if (!landed) return
    const timeout = setTimeout(() => setLanded(null), ARRIVED_MS)
    return () => clearTimeout(timeout)
  }, [landed])

  return landed
}

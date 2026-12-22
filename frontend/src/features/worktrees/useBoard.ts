import { useState } from 'react'
import { WorktreeService, type BoardInfo } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { useRepeatedRead } from '../../lib/useRepeatedRead'

export function useBoard(repoPath: string, refreshKey: unknown) {
  const [board, setBoard] = useState<BoardInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [asked, setAsked] = useState(0)
  useRepeatedRead(
    async (wanted) => {
      try {
        const next = await WorktreeService.Board(repoPath)
        if (!wanted()) return
        setBoard(next)
        setError(null)
      } catch (err: unknown) {
        if (wanted()) setError(errorMessage(err))
      }
    },
    { key: JSON.stringify([repoPath, asked, refreshKey]) },
  )
  return { board, error, refresh: () => setAsked((n) => n + 1) }
}

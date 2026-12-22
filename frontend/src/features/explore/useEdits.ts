import { useEffect, useMemo, useState } from 'react'
import { ExploreService, type MapEditInfo, type WorktreeEditsInfo } from '@current-client-bindings/app'
import { errorMessage } from '../../lib/errors'
import { baseName } from '../../lib/paths'
import { usePerRepository } from '../../lib/usePerRepository'
import { useRepeatedRead } from '../../lib/useRepeatedRead'
import { useStableValue } from '../../lib/useStableValue'
import { byFile, nextChange, withDeletions, within, type EditedFile } from './edits'

interface Seen {
  open: MapEditInfo[] | null
  others: WorktreeEditsInfo[] | null
  error: string | null
  othersError: string | null
}

const NONE: MapEditInfo[] = []
const NOTHING: Seen = { open: null, others: null, error: null, othersError: null }

interface EditsOptions {
  // What was seen is forgotten when it turns off, and kept while it's paused.
  on: boolean
  paused: boolean
  // The other worktrees as well.
  all: boolean
  window: number
  openName: string
  // Changes when the watcher sees an edit in the open worktree.
  version: unknown
}

// The files edited within the window, the latest first, and the time that's judged at.
export function useEdits(
  repoPath: string,
  { on, paused, all, window, openName, version }: EditsOptions,
): { files: EditedFile[]; open: MapEditInfo[]; now: number; error: string | null } {
  const [seen, setSeen] = usePerRepository(on ? repoPath : null, NOTHING)
  const reading = on && !paused

  // The open worktree is watched, and read this seldom in case that failed.
  useRepeatedRead(
    async (wanted) => {
      try {
        const files = await ExploreService.Edits(repoPath)
        if (!wanted()) return
        setSeen((was) => ({ ...was, open: withDeletions(files, was.open ?? undefined, Date.now()), error: null }))
      } catch (error) {
        if (wanted()) setSeen((was) => ({ ...was, error: errorMessage(error) }))
      }
    },
    { key: repoPath, on: reading, soonest: 30_000, version },
  )
  useRepeatedRead(
    async (wanted) => {
      try {
        const found = await ExploreService.OtherEdits(repoPath)
        if (!wanted()) return
        setSeen((was) => ({
          ...was,
          others: found.map((worktree) => {
            const before = was.others?.find(({ path }) => path === worktree.path)?.files
            return {
              ...worktree,
              files: withDeletions(worktree.files, was.others ? (before ?? []) : undefined, Date.now()),
            }
          }),
          othersError: null,
        }))
      } catch (error) {
        if (wanted()) setSeen((was) => ({ ...was, othersError: errorMessage(error) }))
      }
    },
    { key: repoPath, on: reading && all },
  )

  const worktrees = useStableValue([
    { name: openName, files: seen.open ?? [] },
    ...(all ? (seen.others ?? []) : []).map(({ path, branch, files }) => ({ name: branch || baseName(path), files })),
  ])
  const files = useMemo(() => byFile(worktrees), [worktrees])
  const open = useStableValue(seen.open ?? NONE)
  const now = useTime(files, window, reading)
  const shown = useMemo(() => within(files, now, window), [files, now, window])
  const error = seen.error ?? (all ? seen.othersError : null)
  return useMemo(() => ({ files: shown, open, now, error }), [shown, open, now, error])
}

// The time, which moves on only when that changes what's shown.
function useTime(files: EditedFile[], window: number, on: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  // Not in an effect: a file would first show at the step it had by the time before.
  const [judged, setJudged] = useState(window)
  if (judged !== window) {
    setJudged(window)
    if (on) setNow(Date.now())
  }
  useEffect(() => {
    if (on) setNow(Date.now())
  }, [files, on])
  useEffect(() => {
    if (!on) return
    const written = files.flatMap((file) => file.touches.map((touch) => touch.file.written))
    const wait = nextChange(written, now, window)
    if (wait === null) return
    // Many files written over a minute cool together, not each on its own.
    const timer = setTimeout(() => setNow(Date.now()), Math.max(now + wait - Date.now(), 1_000))
    return () => clearTimeout(timer)
  }, [files, now, window, on])
  return now
}

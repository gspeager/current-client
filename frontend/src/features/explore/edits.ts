import type { MapEditInfo } from '@current-client-bindings/app'
import type { Step, StepLegend } from './mapSteps'

const MINUTE = 60_000

// How far back the map goes, in minutes, and how recent each step is, 4 first.
export const EDIT_WINDOWS = [
  { minutes: 5, steps: [1, 2, 5] },
  { minutes: 15, steps: [2, 5, 15] },
  { minutes: 60, steps: [10, 30, 60] },
]

// A file written this recently counts as being written now.
export const LIVE = 10_000

const minutes = (count: number) => (count === 1 ? 'Last minute' : `Last ${count} minutes`)

export function editLegend(window: number): StepLegend[] {
  const steps = EDIT_WINDOWS[window].steps
  return [
    { step: 1, label: 'Earlier' },
    { step: 2, label: minutes(steps[2]) },
    { step: 3, label: minutes(steps[1]) },
    { step: 4, label: minutes(steps[0]) },
  ]
}

export function editStep(written: number, now: number, window: number): Step {
  const at = EDIT_WINDOWS[window].steps.findIndex((top) => now - written < top * MINUTE)
  return (at < 0 ? 1 : 4 - at) as Step
}

// How long until a step changes or the newest file stops being written, or null when
// nothing will.
export function nextChange(written: number[], now: number, window: number): number | null {
  const limits = EDIT_WINDOWS[window].steps.map((top) => top * MINUTE)
  let soonest = Infinity
  for (const at of written) {
    for (const limit of limits) if (at + limit > now) soonest = Math.min(soonest, at + limit - now)
  }
  const live = Math.max(...written.slice(0, 1), 0) + LIVE - now
  if (live > 0) soonest = Math.min(soonest, live)
  return Number.isFinite(soonest) ? soonest : null
}

// Gives a deletion the time it was first seen, since a deleted file has none. One
// from before the first read is left at 0, for not known.
export function withDeletions(files: MapEditInfo[], was: MapEditInfo[] | undefined, now: number): MapEditInfo[] {
  if (!files.some((file) => file.deleted)) return files
  const before = new Map(was?.map((file) => [file.path, file]))
  return files.map((file) => {
    if (!file.deleted) return file
    const last = before.get(file.path)
    return { ...file, written: !was ? 0 : last?.deleted ? last.written : now }
  })
}

interface Touch {
  worktree: string
  file: MapEditInfo
}

export interface EditedFile {
  path: string
  // Each worktree it was edited in, the latest first.
  touches: Touch[]
}

// Every file with the edits that have a time, the latest first.
export function byFile(worktrees: { name: string; files: MapEditInfo[] }[]): EditedFile[] {
  const found = new Map<string, EditedFile>()
  for (const { name, files } of worktrees) {
    for (const file of files) {
      if (!file.written) continue
      const touch = { worktree: name, file }
      const known = found.get(file.path)
      if (known) known.touches.push(touch)
      else found.set(file.path, { path: file.path, touches: [touch] })
    }
  }
  const latest = (a: Touch, b: Touch) => b.file.written - a.file.written
  const files = [...found.values()]
  for (const file of files) file.touches.sort(latest)
  return files.sort((a, b) => latest(a.touches[0], b.touches[0]))
}

// The edits still on the map.
export function within(files: EditedFile[], now: number, window: number): EditedFile[] {
  const since = now - EDIT_WINDOWS[window].minutes * MINUTE
  return files
    .filter((file) => file.touches[0].file.written > since)
    .map((file) => ({ ...file, touches: file.touches.filter((touch) => touch.file.written > since) }))
}

const clock = (at: number) => new Date(at).toLocaleTimeString()

// "written 14:02:31 in main, deleted 14:01:10 in feat". Times rather than ages, since
// the map isn't drawn again every second.
export function describeEdits({ touches }: EditedFile, named: boolean): string {
  return touches
    .map(
      ({ worktree, file }) =>
        `${file.deleted ? 'deleted' : 'written'} ${clock(file.written)}${named ? ` in ${worktree}` : ''}`,
    )
    .join(', ')
}

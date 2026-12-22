import { byFile, describeEdits, editStep, nextChange, withDeletions, within } from './edits'

const MINUTE = 60_000
const NOW = 100 * MINUTE

const edit = (path: string, ago: number, over = {}) => ({
  path,
  written: NOW - ago * MINUTE,
  deleted: false,
  committed: false,
  lines: 1,
  binary: false,
  kind: '',
  ...over,
})

it('cools a file from step to step, and out of the window', () => {
  const steps = [0, 0.9, 1, 1.9, 2, 4.9, 5].map((ago) => editStep(NOW - ago * MINUTE, NOW, 0))
  expect(steps).toEqual([4, 4, 3, 3, 2, 2, 1])
  expect(editStep(NOW - 5 * MINUTE, NOW, 2)).toBe(4)
})

it('waits for the next change, and for nothing once every file is out of the window', () => {
  expect(nextChange([NOW - 90_000, NOW - 4 * MINUTE], NOW, 0)).toBe(30_000)
  // The newest stops being written before it cools.
  expect(nextChange([NOW - 4_000], NOW, 0)).toBe(6_000)
  expect(nextChange([NOW - 5 * MINUTE], NOW, 0)).toBeNull()
  expect(nextChange([], NOW, 0)).toBeNull()
})

it('gives a deletion the time it was first seen, and none to one from before', () => {
  const gone = edit('a.ts', 0, { written: 0, deleted: true })
  const written = (files: { written: number }[]) => files.map((file) => file.written)
  const first = withDeletions([gone], undefined, NOW)
  expect(written(first)).toEqual([0])
  expect(written(withDeletions([gone], first, NOW + 1))).toEqual([0])
  const seen = withDeletions([gone], [edit('a.ts', 3)], NOW)
  expect(written(seen)).toEqual([NOW])
  expect(written(withDeletions([gone], seen, NOW + MINUTE))).toEqual([NOW])
})

it('counts the worktrees a file was edited in within the window', () => {
  const files = byFile([
    { name: 'main', files: [edit('a.ts', 3), edit('b.ts', 1)] },
    { name: 'feat', files: [edit('a.ts', 0), edit('b.ts', 9)] },
  ])
  const shown = within(files, NOW, 0).map(({ path, touches }) => [path, touches.map((touch) => touch.worktree)])
  expect(shown).toEqual([
    ['a.ts', ['feat', 'main']],
    ['b.ts', ['main']],
  ])
  const time = (ago: number) => new Date(NOW - ago * MINUTE).toLocaleTimeString()
  expect(describeEdits(files[0], true)).toBe(`written ${time(0)} in feat, written ${time(3)} in main`)
})

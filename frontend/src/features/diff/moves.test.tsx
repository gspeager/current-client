import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DiffLine, FileDiff } from '@current-client-bindings/app'
import { Block } from '@current-client-bindings/core/moved'
import DiffViewer from './DiffViewer'
import { movedByFile, movedLines } from './moves'

const line = (kind: 'added' | 'removed', n: number) =>
  new DiffLine({
    kind,
    oldLine: kind === 'removed' ? n : 0,
    newLine: kind === 'added' ? n : 0,
    content: `${kind} ${n}`,
  })

// Lines 10 to 14 of old.ts are lines 20 to 25 of new.ts, with one edited to two.
const across = new Block({
  from: { path: 'old.ts', origPath: '', line: 10 },
  to: { path: 'new.ts', origPath: 'was.ts', line: 20 },
  runs: [
    { from: 10, to: 20, lines: 2 },
    { from: 13, to: 24, lines: 2 },
  ],
  moved: 4,
  changed: 2,
})
const within = new Block({
  from: { path: 'new.ts', origPath: 'was.ts', line: 1 },
  to: { path: 'new.ts', origPath: 'was.ts', line: 40 },
  runs: [{ from: 1, to: 40, lines: 2 }],
  moved: 2,
  changed: 0,
})

const diffOf = (lines: DiffLine[]) => new FileDiff({ hunks: [{ header: '@@ -1 +1 @@', raw: 'raw', lines }] })
const newFile = diffOf([
  line('removed', 1),
  line('removed', 2),
  ...[21, 22, 23, 24, 25, 40, 41].map((n) => line('added', n)),
])

it('marks what left a file listed under the name it had', () => {
  expect([...movedLines([across, within], 'was.ts', newFile).keys()]).toEqual(['-1', '-2'])
})

it('marks what moved, not what was edited on the way', () => {
  expect([...movedLines([across, within], 'new.ts', newFile).keys()]).toEqual([
    '+21',
    '+24',
    '+25',
    '+40',
    '+41',
    '-1',
    '-2',
  ])
  const oldFile = diffOf([10, 11, 12, 13, 14].map((n) => line('removed', n)))
  expect([...movedLines([across, within], 'old.ts', oldFile).keys()]).toEqual(['-10', '-11', '-13', '-14'])
})

it.each(['split', 'unified'] as const)('names the other end once a block, and opens it: %s', async (viewMode) => {
  const onOpenMove = vi.fn()
  render(
    <DiffViewer diff={newFile} path="new.ts" viewMode={viewMode} moves={[across, within]} onOpenMove={onOpenMove} />,
  )
  // The block's first line isn't in this diff, so the first one that is names it.
  expect(
    screen
      .getAllByRole('button', { name: /^Moved/ })
      .map((el) => el.getAttribute('aria-label'))
      .sort(),
  ).toEqual(['Moved from old line 1', 'Moved from old.ts, old line 10', 'Moved to line 40'])
  await userEvent.click(screen.getByRole('button', { name: 'Moved from old.ts, old line 10' }))
  expect(onOpenMove).toHaveBeenLastCalledWith({ way: 'from', path: 'old.ts', origPath: '', line: 0, oldLine: 10 })
  await userEvent.click(screen.getByRole('button', { name: 'Moved to line 40' }))
  expect(onOpenMove).toHaveBeenLastCalledWith({ way: 'to', path: 'new.ts', origPath: 'was.ts', line: 40, oldLine: 0 })
})

it('totals each file, a block within one counted once', () => {
  expect([...movedByFile([across, within])]).toEqual([
    ['old.ts', '4 lines moved, 2 changed'],
    ['new.ts', '6 lines moved, 2 changed'],
  ])
})

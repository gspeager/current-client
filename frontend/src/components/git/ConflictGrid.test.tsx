import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ConflictGrid, { columnLines, type GridCell } from './ConflictGrid'

const onSelect = vi.fn()
const cell = (a: number, b: number): GridCell => {
  const pair = [a, b].sort().join()
  if (pair === '0,1') return { files: ['a.ts', 'b.ts'] }
  return pair === '1,2' ? 'unchecked' : 'clean'
}
const view = (names = ['main', 'one', 'two'], selected: [number, number] | null = null, onCompare?: () => void) =>
  render(
    <ConflictGrid
      label="Conflicts"
      names={names}
      cell={cell}
      selected={selected}
      onSelect={onSelect}
      clean="merge."
      onCompare={onCompare}
    />,
  )
const pairs = () => within(screen.getByRole('list', { name: 'Pairs that would conflict' }))
const focused = () => document.activeElement?.getAttribute('aria-label')
const start = () => act(() => document.querySelector<HTMLElement>('[tabindex="0"]')!.focus())

it('says each pair in words and as text', () => {
  view()
  const conflict = screen.getByRole('gridcell', { name: 'main and one, 2 files would conflict' })
  expect(conflict).toHaveTextContent('2')
  expect(screen.getByRole('gridcell', { name: 'one and main, 2 files would conflict' })).toHaveTextContent('2')
  expect(screen.getByRole('gridcell', { name: 'one and two, not checked' })).toHaveTextContent('?')
  expect(screen.getByRole('gridcell', { name: 'main and two, no conflicts' })).toHaveTextContent('·')
  expect(screen.getAllByRole('gridcell')).toHaveLength(6)
})

it('is one tab stop, and the arrow keys pass over a name against itself', async () => {
  view()
  expect(document.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
  start()
  expect(focused()).toBe('main and one, 2 files would conflict')
  await userEvent.keyboard('{ArrowDown}')
  expect(focused()).toBe('two and one, not checked')
  await userEvent.keyboard('{ArrowLeft}')
  expect(focused()).toBe('two and main, no conflicts')
  await userEvent.keyboard('{ArrowUp}{ArrowRight}')
  expect(focused()).toBe('one and two, not checked')
  await userEvent.keyboard('{ArrowRight}')
  expect(focused()).toBe('one and two, not checked')
  await userEvent.keyboard('{Home}')
  expect(focused()).toBe('one and main, 2 files would conflict')
  await userEvent.keyboard('{Enter}')
  expect(onSelect).toHaveBeenCalledWith(1, 0)
})

it('keeps a tab stop when there are fewer names', async () => {
  const { rerender } = view()
  start()
  await userEvent.keyboard('{ArrowDown}')
  rerender(
    <ConflictGrid
      label="Conflicts"
      names={['main', 'one']}
      cell={cell}
      selected={null}
      onSelect={onSelect}
      clean="merge."
    />,
  )
  expect(document.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
})

it('counts the pairs that would conflict, and says what each mark means', () => {
  view()
  expect(screen.getByText('1 of 3 pairs would conflict')).toBeInTheDocument()
  expect(screen.getByText('merges cleanly').parentElement).toHaveTextContent('· merges cleanly')
  expect(screen.getByText('not checked').parentElement).toHaveTextContent('? not checked')
  expect(screen.getByText('files would conflict').parentElement).toHaveTextContent('n files would conflict')
})

it('leaves the unchecked mark out of the legend when every pair is checked', () => {
  render(
    <ConflictGrid
      label="Conflicts"
      names={['main', 'one']}
      cell={cell}
      selected={null}
      onSelect={onSelect}
      clean="merge."
    />,
  )
  expect(screen.getByText('1 of 1 pair would conflict')).toBeInTheDocument()
  expect(screen.queryByText('not checked')).toBeNull()
})

it('lights the names of the pair under the pointer or the keyboard, else the open one', async () => {
  view(['main', 'one', 'two'], [0, 2])
  const lit = () => [...document.querySelectorAll('th.conflict-grid-traced')].map((th) => th.getAttribute('aria-label'))
  expect(lit()).toEqual(['two', 'main', 'two'])
  await userEvent.hover(screen.getByRole('gridcell', { name: /^one and main/ }))
  expect(lit()).toEqual(['main', 'main', 'one'])
  await userEvent.unhover(screen.getByRole('gridcell', { name: /^one and main/ }))
  start()
  expect(lit()).toEqual(['one', 'main', 'one'])
})

it('bands the row and column of the pair under the pointer', async () => {
  view()
  await userEvent.hover(screen.getByRole('gridcell', { name: /^one and two/ }))
  const banded = [...document.querySelectorAll('.conflict-grid-band')].map((td) => td.getAttribute('aria-label'))
  expect(banded).toEqual([
    'main and two, no conflicts',
    'one and main, 2 files would conflict',
    'one and two, not checked',
  ])
})

it('lists every pair that would conflict, at rest', () => {
  view()
  const row = pairs().getByRole('button', { name: /main ×\u00a0one/ })
  expect(row).toHaveTextContent('main × one2 filesa.ts, b.ts')
  expect(row).toHaveAttribute('aria-expanded', 'false')
  expect(pairs().getAllByRole('button')).toHaveLength(1)
})

it('selects the cell from the list', async () => {
  view()
  await userEvent.click(pairs().getByRole('button', { name: /main ×\u00a0one/ }))
  expect(onSelect).toHaveBeenLastCalledWith(0, 1)
})

it('opens the list row of the selected cell, and marks the cell and its mirror', async () => {
  const onCompare = vi.fn()
  view(['main', 'one', 'two'], [1, 0], onCompare)
  expect(screen.getByRole('gridcell', { name: /^one and main/ })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('gridcell', { name: /^main and one/ })).toHaveAttribute('aria-selected', 'true')
  expect(screen.getByRole('gridcell', { name: /^main and two/ })).toHaveAttribute('aria-selected', 'false')
  expect(pairs().getByRole('button', { name: /main ×\u00a0one/ })).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(pairs().getByRole('button', { name: 'b.ts' }))
  expect(onCompare).toHaveBeenLastCalledWith(1, 0, 'b.ts')
  await userEvent.click(pairs().getByRole('button', { name: 'Compare' }))
  expect(onCompare).toHaveBeenLastCalledWith(1, 0)
})

it('says a clean or unchecked pair over the list', () => {
  const { unmount } = view(['main', 'one', 'two'], [0, 2])
  expect(screen.getByRole('region', { name: 'Opened pair' })).toHaveTextContent('main and two merge.')
  expect(pairs().getByRole('button', { name: /main ×\u00a0one/ })).toHaveAttribute('aria-expanded', 'false')
  unmount()
  view(['main', 'one', 'two'], [1, 2])
  expect(screen.getByRole('region', { name: 'Opened pair' })).toHaveTextContent('one and two aren’t checked yet.')
})

it('starts the list at its top once the opened pair isn’t in it', () => {
  const scrollTo = vi.fn()
  const scrollIntoView = vi.fn()
  Object.assign(Element.prototype, { scrollTo, scrollIntoView })
  const { rerender } = view(['main', 'one', 'two'], [0, 1])
  expect(scrollIntoView).toHaveBeenCalled()
  expect(scrollTo).not.toHaveBeenCalled()
  rerender(
    <ConflictGrid
      label="Conflicts"
      names={['main', 'one', 'two']}
      cell={cell}
      selected={[0, 2]}
      onSelect={onSelect}
      clean="merge."
    />,
  )
  expect(scrollTo).toHaveBeenLastCalledWith({ top: 0 })
})

it('says so in one sentence when no pair would conflict', () => {
  render(
    <ConflictGrid
      label="Conflicts"
      names={['one', 'two']}
      cell={() => 'clean'}
      selected={null}
      onSelect={onSelect}
      clean="merge."
    />,
  )
  expect(screen.getByText('No pairs would conflict.')).toBeInTheDocument()
  expect(screen.queryByRole('list', { name: 'Pairs that would conflict' })).toBeNull()
})

it('names the columns by the last part of each name, up to eight', () => {
  const { unmount } = view(['main', 'agent/one', 'two'])
  expect(screen.getByRole('columnheader', { name: 'agent/one' })).toHaveTextContent('2one')
  unmount()
  view(Array.from({ length: 9 }, (_, i) => `b${i}`))
  expect(screen.getByRole('columnheader', { name: 'b1' })).toHaveTextContent(/^2$/)
})

it('breaks a column name after a hyphen only where both halves fit', () => {
  expect(columnLines('docs-refresh')).toEqual(['docs-refresh'])
  expect(columnLines('auth-sessions')).toEqual(['auth-', 'sessions'])
  expect(columnLines('billing-proration')).toEqual(['billing-', 'proration'])
  expect(columnLines('search-typeahead-experiment')).toEqual(['search-typeahead-experiment'])
  expect(columnLines('averyverylongname')).toEqual(['averyverylongname'])
})

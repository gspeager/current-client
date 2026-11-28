import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ConflictGrid, { OpenedPair, type GridCell } from './ConflictGrid'

const onSelect = vi.fn()
const cell = (a: number, b: number): GridCell => {
  const pair = [a, b].sort().join()
  if (pair === '0,1') return { files: ['a.ts', 'b.ts'] }
  return pair === '1,2' ? 'unchecked' : 'clean'
}
const view = (names = ['main', 'one', 'two']) =>
  render(<ConflictGrid label="Conflicts" names={names} cell={cell} selected={null} onSelect={onSelect} />)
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
  rerender(<ConflictGrid label="Conflicts" names={['main', 'one']} cell={cell} selected={null} onSelect={onSelect} />)
  expect(document.querySelectorAll('[tabindex="0"]')).toHaveLength(1)
})

it('counts the pairs that would conflict, and says what each mark means', () => {
  view()
  expect(screen.getByText('1 of 3 pairs would conflict')).toBeInTheDocument()
  expect(screen.getByText('merges cleanly').parentElement).toHaveTextContent('· merges cleanly')
  expect(screen.getByText('not checked').parentElement).toHaveTextContent('? not checked')
  expect(screen.getByText('Open a pair to list its files.')).toBeInTheDocument()
})

it('leaves the unchecked mark out of the legend when every pair is checked', () => {
  render(<ConflictGrid label="Conflicts" names={['main', 'one']} cell={cell} selected={null} onSelect={onSelect} />)
  expect(screen.getByText('1 of 1 pair would conflict')).toBeInTheDocument()
  expect(screen.queryByText('not checked')).toBeNull()
})

it('lights the names of the pair under the pointer or the keyboard, else the open one', async () => {
  render(
    <ConflictGrid label="Conflicts" names={['main', 'one', 'two']} cell={cell} selected={[0, 2]} onSelect={onSelect} />,
  )
  const lit = () => [...document.querySelectorAll('th.conflict-grid-traced')].map((th) => th.getAttribute('aria-label'))
  expect(lit()).toEqual(['two', 'main', 'two'])
  await userEvent.hover(screen.getByRole('gridcell', { name: /^one and main/ }))
  expect(lit()).toEqual(['main', 'main', 'one'])
  await userEvent.unhover(screen.getByRole('gridcell', { name: /^one and main/ }))
  start()
  expect(lit()).toEqual(['one', 'main', 'one'])
})

it('draws the open pair beside the grid', () => {
  render(
    <ConflictGrid
      label="Conflicts"
      names={['main', 'one']}
      cell={cell}
      selected={[0, 1]}
      onSelect={onSelect}
      opened={<OpenedPair names={['main', 'one']} found={cell(0, 1)} clean="merge without conflicts." />}
    />,
  )
  expect(screen.getByRole('region', { name: 'Opened pair' })).toHaveTextContent('main and one: 2 files would conflict.')
  expect(screen.queryByText('Open a pair to list its files.')).toBeNull()
})

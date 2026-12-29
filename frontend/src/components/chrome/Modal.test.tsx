import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { act, render, screen } from '@testing-library/react'
import Modal from './Modal'
import ScrollCue from './ScrollCue'

const dialog = (title: string) => (
  <Modal key={title} title={title} onClose={() => {}} className="test-panel">
    <input aria-label={`${title} field`} />
  </Modal>
)
const wait = (ms: number) => act(() => new Promise((resolve) => setTimeout(resolve, ms)))

function Panel() {
  const panel = useRef<HTMLElement>(null)
  useLayoutEffect(() => panel.current?.focus(), [])
  return <aside ref={panel} tabIndex={-1} aria-label="Panel" />
}

beforeEach(() => {
  vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue([new DOMRect()] as never)
})

it('gives the focus back when it closes, unless what closed it opened something that has it', async () => {
  const view = (shown: ReactNode) => (
    <>
      <button>Opener</button>
      {shown}
    </>
  )
  const { rerender } = render(view(null))
  screen.getByRole('button', { name: 'Opener' }).focus()
  rerender(view(dialog('First')))
  expect(screen.getByLabelText('First field')).toHaveFocus()
  rerender(view(<Panel />))
  await wait(10)
  expect(screen.getByRole('complementary', { name: 'Panel' })).toHaveFocus()

  rerender(view(null))
  screen.getByRole('button', { name: 'Opener' }).focus()
  rerender(view(dialog('First')))
  rerender(view(null))
  await wait(10)
  expect(screen.getByRole('button', { name: 'Opener' })).toHaveFocus()
})

it('opens on Close when nothing inside takes the focus', () => {
  render(
    <Modal title="Shortcuts" onClose={() => {}} className="test-panel">
      <div>
        <ScrollCue />
      </div>
    </Modal>,
  )
  expect(screen.getByRole('button', { name: 'Close' })).toHaveFocus()
})

it('dims the window once, for a dialog over another and for one that takes its place', async () => {
  // The last test's dialog closed only just now.
  await wait(60)
  const overlay = (title: string) => getComputedStyle(screen.getByRole('dialog', { name: title }).parentElement!)
  const { rerender } = render(dialog('First'))
  expect(overlay('First').animation).not.toBe('none')
  expect(overlay('First').background).toContain('--overlay')
  rerender(
    <>
      {dialog('First')}
      {dialog('Over it')}
    </>,
  )
  const above = document.querySelectorAll('.modal-overlay')[1]
  expect(getComputedStyle(above).background).not.toContain('--overlay')

  rerender(dialog('Instead'))
  expect(overlay('Instead').animation).toBe('none')
})

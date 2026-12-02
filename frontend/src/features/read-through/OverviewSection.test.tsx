import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import OverviewSection from './OverviewSection'

const show = (open: boolean) =>
  render(
    <OverviewSection title="Notes" summary="2 notes" open={open}>
      <p>A note</p>
    </OverviewSection>,
  )

const details = () => screen.getByRole('region', { name: 'Notes' }).querySelector('details')!

it('opens as asked until it is opened or closed by hand, which it keeps', async () => {
  const { unmount } = show(true)
  expect(details()).toHaveAttribute('open')
  await userEvent.click(screen.getByText('Notes'))
  expect(details()).not.toHaveAttribute('open')
  unmount()
  show(true)
  expect(details()).not.toHaveAttribute('open')
})

it('opens again when it comes to need a look after being closed', async () => {
  const section = (open: boolean) => (
    <OverviewSection title="Tasks" summary="Passed" open={open}>
      <p>Checks passed</p>
    </OverviewSection>
  )
  const { rerender } = render(section(false))
  const tasks = () => screen.getByRole('region', { name: 'Tasks' }).querySelector('details')!
  await userEvent.click(screen.getByText('Tasks'))
  await userEvent.click(screen.getByText('Tasks'))
  expect(tasks()).not.toHaveAttribute('open')
  rerender(section(true))
  expect(tasks()).toHaveAttribute('open')
})

it('is only its title and summary with nothing to open', () => {
  render(<OverviewSection title="Would conflict" summary="Merges into main cleanly" open={false} />)
  const section = screen.getByRole('region', { name: 'Would conflict' })
  expect(section.querySelector('details')).toBeNull()
  expect(section).toHaveTextContent('Would conflictMerges into main cleanly')
})

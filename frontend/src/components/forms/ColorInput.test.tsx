import { act, fireEvent, render, screen } from '@testing-library/react'
import ColorInput from './ColorInput'

it('reports only the color a drag rests on', () => {
  vi.useFakeTimers()
  onTestFinished(() => void vi.useRealTimers())
  const onChange = vi.fn()
  render(<ColorInput color="#111111" onChange={onChange} ariaLabel="Color" />)
  const input = screen.getByLabelText('Color')

  for (const value of ['#222222', '#333333']) {
    fireEvent.change(input, { target: { value } })
    act(() => void vi.advanceTimersByTime(100))
  }
  expect(input).toHaveValue('#333333')
  act(() => void vi.advanceTimersByTime(200))
  expect(onChange.mock.calls).toEqual([['#333333']])
})

import { fireEvent, render } from '@testing-library/react'
import WorkingIcon from './WorkingIcon'

// jsdom has no AnimationEvent, so React listens for the prefixed name there.
const endTurn = (icon: Element) => fireEvent(icon, new Event('webkitAnimationIteration', { bubbles: true }))

describe('WorkingIcon', () => {
  it('finishes the turn it is on, then holds still', () => {
    const { container, rerender } = render(<WorkingIcon working={false} />)
    const icon = container.querySelector('svg')!
    expect(icon).not.toHaveClass('working-icon')

    rerender(<WorkingIcon working />)
    endTurn(icon)
    expect(icon).toHaveClass('working-icon')

    rerender(<WorkingIcon working={false} />)
    expect(icon).toHaveClass('working-icon')
    endTurn(icon)
    expect(icon).not.toHaveClass('working-icon')
  })
})

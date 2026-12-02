import { act, fireEvent, render, screen } from '@testing-library/react'
import TitleTooltips from './TitleTooltips'

const box = (left: number, width: number) => new DOMRect(left, 100, width, 20)

function Panes({ paneLeft, inset }: { paneLeft: number; inset: number }) {
  return (
    <div ref={(el) => el && (el.getBoundingClientRect = () => box(paneLeft, 600))} data-pane="main">
      <button
        ref={(el) => el && (el.getBoundingClientRect = () => box(paneLeft + inset, 20))}
        title="Run"
        data-tooltip-place="left"
      >
        watch
      </button>
    </div>
  )
}

// The tooltip is 40 wide and 6 from its owner, which is this far into a pane that starts at 200.
function showTip(inset: number) {
  vi.useFakeTimers()
  vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(40)
  const { container } = render(<Panes paneLeft={200} inset={inset} />)
  render(<TitleTooltips root={container} />)
  fireEvent.mouseOver(screen.getByRole('button'))
  act(() => vi.runAllTimers())
  return screen.getByRole('tooltip')
}

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('a tooltip to the left of its owner', () => {
  it('stays there while its pane has room', () => {
    expect(showTip(60).style.left).toBe('214px')
  })

  it("goes to the owner's right where it would cross its pane's left edge", () => {
    expect(showTip(10).style.left).toBe('236px')
  })
})

import { act, render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import SyncNotices from './SyncNotices'

type Operation = ComponentProps<typeof SyncNotices>['pullOp']

const operation = (running: boolean): Operation => ({
  running,
  error: null,
  setError: vi.fn(),
  run: vi.fn(),
  cancel: vi.fn(),
})

const notices = (pulling: boolean) => (
  <SyncNotices
    pullOp={operation(pulling)}
    pushOp={operation(false)}
    onPullMerge={vi.fn()}
    onPullRebase={vi.fn()}
    pushed={null}
    onCreateChange={vi.fn()}
    onDismissPushed={vi.fn()}
  />
)

describe('SyncNotices', () => {
  afterEach(() => void vi.useRealTimers())

  it('leaves a quick pull unannounced, so the window below never moves, and shows a slow one', () => {
    vi.useFakeTimers()
    const { container, rerender } = render(notices(false))

    rerender(notices(true))
    act(() => void vi.advanceTimersByTime(200))
    expect(container).toBeEmptyDOMElement()
    rerender(notices(false))

    // The first pull's time doesn't count towards the second's.
    rerender(notices(true))
    act(() => void vi.advanceTimersByTime(200))
    expect(container).toBeEmptyDOMElement()
    act(() => void vi.advanceTimersByTime(200))
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()

    rerender(notices(false))
    expect(container).toBeEmptyDOMElement()
  })
})

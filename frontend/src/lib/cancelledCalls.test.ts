import { CancellablePromise, CancelledRejectionError } from '@wailsio/runtime'
import { isLateRejectionOfCancelledCall, quietCancelledCalls } from './cancelledCalls'

describe('quietCancelledCalls', () => {
  it('knows the late rejection of a cancelled call from the runtime’s other reports', () => {
    const promise = new CancellablePromise<void>(() => {})
    expect(isLateRejectionOfCancelledCall(new CancelledRejectionError(promise, new Error('cancelled')))).toBe(true)
    expect(
      isLateRejectionOfCancelledCall(
        new CancelledRejectionError(promise, new Error('boom'), 'Unhandled exception in oncancelled callback.'),
      ),
    ).toBe(false)
    expect(isLateRejectionOfCancelledCall(new Error('Unhandled rejection in cancelled promise.'))).toBe(false)
  })

  it('marks only that rejection handled', () => {
    quietCancelledCalls()
    quietCancelledCalls()
    const promise = new CancellablePromise<void>(() => {})
    const late = new Event('unhandledrejection', { cancelable: true }) as PromiseRejectionEvent
    Object.defineProperty(late, 'reason', { value: new CancelledRejectionError(promise, new Error('cancelled')) })
    window.dispatchEvent(late)
    expect(late.defaultPrevented).toBe(true)

    const other = new Event('unhandledrejection', { cancelable: true }) as PromiseRejectionEvent
    Object.defineProperty(other, 'reason', { value: new Error('real failure') })
    window.dispatchEvent(other)
    expect(other.defaultPrevented).toBe(false)
  })
})

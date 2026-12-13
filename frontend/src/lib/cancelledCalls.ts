// A binding call cancelled from here stops its Go work, which then returns a
// "cancelled" error. The Wails runtime reports that late rejection of an
// already cancelled promise as unhandled, though nothing waits for it, so it is
// marked handled. The runtime's other reports, of a cancel callback that threw,
// still come through.
const LATE_REJECTION = 'Unhandled rejection in cancelled promise.'

let installed = false

export function isLateRejectionOfCancelledCall(reason: unknown): boolean {
  return (
    reason instanceof Error && reason.name === 'CancelledRejectionError' && reason.message.startsWith(LATE_REJECTION)
  )
}

export function quietCancelledCalls(): void {
  if (installed || typeof window === 'undefined') return
  installed = true
  window.addEventListener('unhandledrejection', (event) => {
    if (isLateRejectionOfCancelledCall(event.reason)) event.preventDefault()
  })
}

import '@testing-library/jest-dom/vitest'

vi.mock('@current-client-bindings/app', async (importOriginal) => {
  const { mockServices } = await import('./bindings')
  return mockServices(await importOriginal())
})

// The runtime starts a timer as it loads that reads window 50 ms later, which
// throws once a short test file has finished.
const { setInterval } = window
window.setInterval = (() => 0) as unknown as typeof setInterval
await import('@wailsio/runtime')
window.setInterval = setInterval

// A desktop window, wider than the narrow-layout breakpoints.
window.innerWidth = 1600

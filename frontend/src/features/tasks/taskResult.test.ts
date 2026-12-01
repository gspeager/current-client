import { summarizeResults } from './taskResult'

it('says when a result no longer ran on the code as it is', () => {
  const current = { passed: true, state: 'current' }
  const outdated = { passed: true, state: 'outdated' }
  expect(summarizeResults([current])).toBe('Passed')
  expect(summarizeResults([outdated])).toBe('Passed · out of date')
  expect(summarizeResults([current, outdated])).toBe('Passed · 1 out of date')
  expect(summarizeResults([{ passed: false, state: 'unknown' }, current])).toBe('1 failed · 1 out of date')
})

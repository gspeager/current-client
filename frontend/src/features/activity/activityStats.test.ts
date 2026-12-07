import { describe, expect, it } from 'vitest'
import { peakDayCommits } from './activityStats'

describe('peakDayCommits', () => {
  it('returns 0 for no activity', () => {
    expect(peakDayCommits([])).toBe(0)
  })
})

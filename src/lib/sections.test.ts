import { describe, expect, it } from 'vitest'
import { scoreBandLabel, SCORE_FLOORS } from './sections'

describe('scoreBandLabel', () => {
  it('names bands in the scale the poster shows', () => {
    expect(scoreBandLabel(90, 'game')).toBe('90–100%')
    expect(scoreBandLabel(70, 'movie')).toBe('7.0–7.9')
    expect(scoreBandLabel(0, 'tv')).toBe('Below 6.0')
    expect(scoreBandLabel(80, 'book')).toBe('4.0–4.4 ★')
    expect(scoreBandLabel(60, null)).toBe('60–69 pts')
  })
  it('has a label for every floor', () => {
    for (const lo of SCORE_FLOORS) expect(scoreBandLabel(lo, null)).not.toBe('')
  })
})

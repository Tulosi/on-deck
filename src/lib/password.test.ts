import { describe, expect, it } from 'vitest'
import { rateStrength, strengthOf } from './password'

describe('rateStrength', () => {
  it('turns away only the obvious: one bar, weak', () => {
    expect(rateStrength(0, 2, 12)).toEqual({ bars: 1, band: 'weak' })
    expect(rateStrength(1, 5, 14)).toEqual({ bars: 1, band: 'weak' })
  })
  it('accepts a fair one with two bars', () => {
    expect(rateStrength(2, 7, 9)).toEqual({ bars: 2, band: 'fair' })
  })
  it('shows three for good', () => {
    expect(rateStrength(3, 9, 16)).toEqual({ bars: 3, band: 'good' })
  })
  it('keeps four for the top score with the recommended length and a trillion guesses', () => {
    expect(rateStrength(4, 14, 14)).toEqual({ bars: 4, band: 'strong' })
    expect(rateStrength(4, 14, 13).bars).toBe(3) // under the recommended length
    expect(rateStrength(4, 11, 20).bars).toBe(3) // top score but under a trillion guesses
  })
})

describe('with the real checker', () => {
  const bars = async (p: string) => {
    const s = await strengthOf(p)
    return rateStrength(s.score, s.guessesLog10, p.length).bars
  }
  it('spreads real passwords over the stages instead of lighting everything', async () => {
    expect(await bars('password1234')).toBe(1)
    expect(await bars('blue-sky')).toBe(2)
    expect(await bars('summer2024abc')).toBe(3)
    expect(await bars('purple-tractor-moon')).toBe(4)
  })
})

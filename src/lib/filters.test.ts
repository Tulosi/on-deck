import { describe, expect, it } from 'vitest'
import { filtersToParams, parseFilters } from './filters'

describe('filters round trip', () => {
  it.each(['', 'type=game&status=wanted', 'type=tv,movie&sort=release&group=priority', 'status=-dropped&genre=Action'])(
    'parse then serialise keeps %j',
    (qs) => {
      const once = filtersToParams(parseFilters(new URLSearchParams(qs))).toString()
      const twice = filtersToParams(parseFilters(new URLSearchParams(once))).toString()
      expect(twice).toBe(once)
    },
  )

  it('ignores junk values instead of crashing', () => {
    expect(() => parseFilters(new URLSearchParams('type=nope&sort=zzz&group=%%%'))).not.toThrow()
  })
})

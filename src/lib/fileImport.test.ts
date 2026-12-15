import { describe, expect, it } from 'vitest'
import { bandOf, DEFAULT_MAP, parseCsv, ratingOf, stars } from './fileImport'

describe('parseCsv', () => {
  it('reads headers, quoted commas, doubled quotes and newlines inside quotes', () => {
    const rows = parseCsv('Name,Note\r\n"Smith, J","said ""hi"""\n"two\nlines",x\n')
    expect(rows).toEqual([
      { Name: 'Smith, J', Note: 'said "hi"' },
      { Name: 'two\nlines', Note: 'x' },
    ])
  })
  it('ignores a byte-order mark', () => {
    expect(parseCsv('﻿A,B\n1,2')).toEqual([{ A: '1', B: '2' }])
  })
  it('returns nothing for an empty file', () => {
    expect(parseCsv('')).toEqual([])
  })
})

describe('rating bands', () => {
  it.each([
    [5, false, 'top'],
    [4, false, 'good'],
    [3.5, false, 'good'],
    [3, false, 'mid'],
    [2.5, false, 'mid'],
    [2, false, 'low'],
    [undefined, false, undefined],
    [undefined, true, 'top'],
    [2, true, 'top'],
  ])('%s stars, loved %s → %s', (s, loved, band) => expect(bandOf(s, loved)).toBe(band))

  it('maps a band to a verdict and favourite', () => {
    expect(ratingOf(DEFAULT_MAP, 5)).toEqual({ verdict: 'liked', favourite: true })
    expect(ratingOf(DEFAULT_MAP, 4)).toEqual({ verdict: 'liked', favourite: false })
    expect(ratingOf(DEFAULT_MAP, 3)).toEqual({ verdict: null, favourite: false })
    expect(ratingOf(DEFAULT_MAP, 1)).toEqual({ verdict: 'disliked', favourite: false })
    expect(ratingOf(DEFAULT_MAP, undefined)).toEqual({ verdict: null, favourite: false })
  })

  it('draws half stars', () => {
    expect(stars(3.5)).toBe('★★★½')
    expect(stars(4)).toBe('★★★★')
  })
})

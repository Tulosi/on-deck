import { describe, expect, it } from 'vitest'
import { parseFilters } from './filters'
import { describeView, shareableView } from './sharedView'

const view = (qs: string) => parseFilters(new URLSearchParams(qs))

describe('shareableView', () => {
  it('carries nothing for the plain library', () => {
    expect(shareableView(view('')).view).toBe('')
  })

  it('keeps shareable filters, group and sort as a sorted query string', () => {
    const v = shareableView(view('type=game&status=wanted&group=status&sort=score'))
    expect(v.view).toBe('group=status&sort=score&status=wanted&type=game')
    expect(v.mediaType).toBe('game')
    expect(v.leftOut).toEqual([])
  })

  it('leaves out private sorts and says so', () => {
    const v = shareableView(view('type=game&sort=price'))
    expect(v.view).not.toContain('sort=')
    expect(v.leftOut.join(' ')).toMatch(/sort by/i)
  })

  it('leaves out filters a viewer cannot reproduce', () => {
    const v = shareableView(view('type=game&deal=on_sale&status=wanted'))
    expect(v.view).toBe('status=wanted&type=game')
    expect(v.leftOut).toContain('deals')
  })

  it('sets a media type only when exactly one is picked', () => {
    expect(shareableView(view('type=game,tv')).mediaType).toBeNull()
  })
})

describe('describeView', () => {
  it('names the view in plain words', () => {
    expect(describeView(view('type=game&group=status&sort=score'))).toBe('Games, grouped by Status, sorted by Score')
  })
})

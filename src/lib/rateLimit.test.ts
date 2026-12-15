import { describe, expect, it } from 'vitest'
import { tooMany } from '../../supabase/functions/_shared/rateLimit'
import { isPrivateIp } from '../../supabase/functions/_shared/netAddr'

describe('tooMany', () => {
  it('lets the limit through, then stops, then recovers', () => {
    const t = 1_000_000
    for (let i = 0; i < 3; i++) expect(tooMany('a', 3, 1000, t + i)).toBe(false)
    expect(tooMany('a', 3, 1000, t + 10)).toBe(true)
    expect(tooMany('a', 3, 1000, t + 2000)).toBe(false)
  })
  it('keeps callers apart', () => {
    expect(tooMany('x', 1, 1000, 5)).toBe(false)
    expect(tooMany('y', 1, 1000, 5)).toBe(false)
  })
})

describe('isPrivateIp', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '192.168.1.5',
    '172.20.0.1',
    '169.254.169.254',
    '100.64.0.1',
    '0.0.0.0',
    '::1',
    'fd00::1',
    'fe80::1',
    '::ffff:10.0.0.1',
  ])('refuses %s', (ip) => expect(isPrivateIp(ip)).toBe(true))
  it.each(['8.8.8.8', '104.16.1.1', '172.32.0.1', '2606:4700::1111'])('allows %s', (ip) => expect(isPrivateIp(ip)).toBe(false))
})

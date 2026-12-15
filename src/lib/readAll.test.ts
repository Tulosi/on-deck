import { describe, expect, it } from 'vitest'
import { PAGE, readAll } from './readAll'

const table = (n: number) => Array.from({ length: n }, (_, i) => i)
const pager = (rows: number[]) => async (from: number, to: number) => ({ data: rows.slice(from, to + 1), error: null })

describe('readAll', () => {
  it.each([0, 1, PAGE - 1, PAGE, PAGE + 1, 2 * PAGE, 2 * PAGE + 7])('reads all %i rows', async (n) => {
    const { data, error } = await readAll(pager(table(n)))
    expect(error).toBeNull()
    expect(data).toHaveLength(n)
  })
  it('stops and reports an error from any page', async () => {
    let calls = 0
    const res = await readAll<number>(async () =>
      ++calls === 2 ? { data: null, error: { message: 'boom' } } : { data: table(PAGE), error: null },
    )
    expect(res.error?.message).toBe('boom')
    expect(res.data).toHaveLength(PAGE)
  })
})

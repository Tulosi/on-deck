import { beforeEach, describe, expect, it, vi } from 'vitest'

const invoke = vi.fn()
vi.mock('./data', () => ({ data: { functions: { invoke } } }))

beforeEach(() => {
  invoke.mockReset()
  vi.resetModules()
})

const notSetUp = () =>
  Object.assign(new Error('x'), { context: new Response(JSON.stringify({ error: 'not_set_up_movies' }), { status: 503 }) })

describe('refreshTitle', () => {
  it('stops asking a source that has no key on this server, but keeps asking the others', async () => {
    invoke.mockRejectedValue(notSetUp())
    const { refreshTitle } = await import('./titleSources')
    await refreshTitle('movie:tmdb:1')
    await refreshTitle('movie:tmdb:2')
    await refreshTitle('tv:tmdb:3')
    expect(invoke).toHaveBeenCalledTimes(1)
    invoke.mockResolvedValue({})
    await refreshTitle('book:hardcover:9')
    expect(invoke).toHaveBeenCalledTimes(2)
  })

  it('keeps asking after an ordinary failure', async () => {
    invoke.mockRejectedValue(new Error('network'))
    const { refreshTitle } = await import('./titleSources')
    await refreshTitle('movie:tmdb:1')
    await refreshTitle('movie:tmdb:2')
    expect(invoke).toHaveBeenCalledTimes(2)
  })
})

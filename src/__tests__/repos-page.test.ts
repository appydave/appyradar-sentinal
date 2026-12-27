import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { request } from 'node:http'
import type { AddressInfo } from 'node:net'
import { createPageServer } from '../access/page/server.js'

let port = 0, counts = 0
const server = createPageServer({ port: () => port, read: () => ({ view: null }), count: () => { counts++; return true } })
beforeAll(async () => { await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); port = (server.address() as AddressInfo).port })
afterAll(() => { server.close() })

const call = (path: string, headers: Record<string, string> = {}, method = 'GET') => new Promise<number>(resolve => {
  request({ host: '127.0.0.1', port, path, method, headers: { host: `127.0.0.1:${port}`, ...headers } }, res => { res.resume(); resolve(res.statusCode!) }).end()
})
const own = () => `http://127.0.0.1:${port}`

describe('page server', () => {
  it('answers its own names', async () => {
    expect(await call('/api/repos')).toBe(200)
    expect(await call('/health', { host: `localhost:${port}` })).toBe(200)
  })
  it('403 for a made-up Host', async () => { expect(await call('/api/repos', { host: `evil.example:${port}` })).toBe(403) })
  it('403 for a made-up Origin', async () => { expect(await call('/api/repos', { origin: 'http://evil.example' })).toBe(403) })
  it('403 for a POST with no Origin', async () => { expect(await call('/api/repos/count', {}, 'POST')).toBe(403) })
  it('a plain GET never starts a count; an own-origin POST does', async () => {
    counts = 0
    for (const p of ['/', '/api/repos', '/health', '/api/repos/count']) await call(p)
    expect(counts).toBe(0)
    expect(await call('/api/repos/count', { origin: own() }, 'POST')).toBe(202)
    expect(counts).toBe(1)
  })
})

/**
 * The page's small web server. It lists private names, so it answers only to
 * its own address and refuses other people's pages.
 */
import { createServer, type ServerResponse } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const FILES: Record<string, [string, string]> = {
  '/':        ['index.html', 'text/html; charset=utf-8'],
  '/page.js': ['page.js', 'text/javascript; charset=utf-8'],
}

export function createPageServer(o: {
  port: () => number
  /** What `/api/repos` answers. */
  read: () => { view: { countedAt: string } | null; counting?: boolean }
  /** Starts a count; false when one is already running. */
  count: () => boolean
}) {
  const send = (res: ServerResponse, status: number, body: string, type = 'application/json') => {
    res.writeHead(status, {
      'content-type': type,
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; img-src data:; base-uri 'none'; frame-ancestors 'none'",
    })
    res.end(body)
  }

  return createServer((req, res) => {
    const hosts = [`localhost:${o.port()}`, `127.0.0.1:${o.port()}`]
    const origin = req.headers.origin
    const ownOrigin = !!origin && hosts.some(h => origin === `http://${h}`)
    if (!hosts.includes(req.headers.host ?? '')) return send(res, 403, '{"error":"wrong host"}')
    if (origin ? !ownOrigin : req.method === 'POST') return send(res, 403, '{"error":"wrong origin"}')

    const path = (req.url ?? '/').split('?')[0]!
    try {
      if (req.method === 'POST' && path === '/api/repos/count') {
        const started = o.count()
        return send(res, started ? 202 : 409, JSON.stringify({ started }))
      }
      if (req.method !== 'GET') return send(res, 405, '{"error":"not allowed"}')
      if (path === '/api/repos') return send(res, 200, JSON.stringify(o.read()))
      if (path === '/health') {
        const now = o.read()
        return send(res, 200, JSON.stringify({ ok: true, countedAt: now.view?.countedAt ?? null, counting: !!now.counting }))
      }
      const file = FILES[path]
      if (file) return send(res, 200, readFileSync(join(HERE, file[0]), 'utf8'), file[1])
      return send(res, 404, '{"error":"not found"}')
    } catch (e: any) {
      return send(res, 500, JSON.stringify({ error: String(e.message ?? e) }))
    }
  })
}

import { describe, it, expect } from 'vitest'
import { gatherGitHub } from '../collect/repos/github.js'

const line = (id: number, full_name: string) => JSON.stringify({ id, full_name, visibility: 'private', fork: false, archived: false, size: 1, pushed_at: null, admin: false })
const calls: string[][] = []
let busy = 0, most = 0
const gh = async (args: string[]) => {
  calls.push(args)
  const url = args.find(a => a === 'user' || a.startsWith('user') || a.startsWith('orgs/'))!
  most = Math.max(most, ++busy); await new Promise(r => setTimeout(r, 5)); busy--
  const ok = (stdout: string) => ({ ok: true, stdout, stderr: '' })
  if (url === 'user') return ok('me-made-up\n')
  if (url.startsWith('user/orgs')) return ok(Array.from({ length: 9 }, (_, i) => `org${i}-made-up`).join('\n') + '\n')
  if (url.startsWith('orgs/org3-made-up/')) return { ok: false, stdout: line(1, 'org3-made-up/half'), stderr: 'HTTP 502', error: 'exit 1' }
  if (url.startsWith('user/repos') && url.includes('collaborator')) return ok([line(50, 'friend-made-up/shared'), line(51, 'org1-made-up/x')].join('\n'))
  if (url.startsWith('user/repos')) return ok(line(2, 'me-made-up/mine'))
  return ok(line(10 + Number(url.match(/org(\d)/)![1]), url.split('/')[1] + '/a'))
}

describe('asking GitHub', () => {
  it('reads every owner, at most 6 at once, never changes anything', async () => {
    const g = await gatherGitHub(gh)
    expect(g.owners).toHaveLength(10)
    expect(most).toBeLessThanOrEqual(6)
    expect(most).toBeGreaterThan(1)
    expect(g.shared!.map(r => r.fullName)).toEqual(['friend-made-up/shared'])
    for (const c of calls) {
      expect(c[0]).toBe('api')
      expect(c.some(a => /^(-X|--method|-f|-F|--field|--raw-field|--input)/.test(a))).toBe(false)
    }
  })
  it('a failed owner has an error and no half set of rows', async () => {
    const g = await gatherGitHub(gh)
    const bad = g.owners.find(o => o.login === 'org3-made-up')!
    expect(bad.error).toContain('502')
    expect(bad.repos).toBeUndefined()
  })
})

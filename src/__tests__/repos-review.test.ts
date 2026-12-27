import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runCount, forgetOwner } from '../collect/repos/count.js'
import { lockHeld, takeLock } from '../collect/repos/lock.js'
const R = (id: number, fullName: string, visibility: any) => ({ id, fullName, visibility, fork: false, archived: false, sizeKb: 1, pushedAt: null, admin: true })
const scan = async () => ({ clones: [], searched: [], notSearched: [], unreadableFolders: [], listsAt: null })
const many = Array.from({ length: 20 }, (_, i) => R(100 + i, `a/p${i}`, 'private'))
function rig() {
  const d = mkdtempSync(join(tmpdir(), 'review-')); const g = join(d, 'g'); mkdirSync(g)
  const run = (owners: any[], o: any = {}) => runCount({ stateDir: join(d, 's'), snapshotDir: join(d, 'n'), machines: o.machines ?? [], scan: o.scan ?? scan, guard: { dir: g, writing: true, push: o.push }, gather: async () => ({ owners, orgsListed: true, shared: [], problems: [] }), now: o.now })
  return { d, g, run, priv: () => readFileSync(join(g, 'private-repos.txt'), 'utf8').split('\n').filter(Boolean) }
}
const A = (repos: any[]) => ({ login: 'a', kind: 'org', repos }), Bbad = { login: 'b', kind: 'org', error: 'x' }, B = { login: 'b', kind: 'org', repos: [R(1, 'b/k', 'private')] }
describe('from the review', () => {
  it('renamed AND public in an incomplete count: old name comes off', async () => {
    const x = rig(); await x.run([A([...many, R(7, 'a/old', 'private')]), B])
    expect(x.priv()).toContain('a/old')
    await x.run([A([...many, R(7, 'a/new', 'public')]), Bbad])
    expect(x.priv()).not.toContain('a/old')
  })
  it('renamed private first, public later, still incomplete', async () => {
    const x = rig(); await x.run([A([...many, R(7, 'a/old', 'private')]), B])
    await x.run([A([...many, R(7, 'a/new', 'private')]), Bbad])
    await x.run([A([...many, R(7, 'a/new', 'public')]), Bbad])
    expect(x.priv()).not.toContain('a/old')
  })
  it('a Mac asleep when a repo came off still gets the list next time', async () => {
    const x = rig(); const got: string[][] = []; let awake = true
    const o = { machines: [{ name: 'm', host: 'm' }], scan: async () => { if (!awake) throw new Error('asleep'); return scan() }, push: async () => { got.push(x.priv()); return true } }
    await x.run([A([...many, R(7, 'a/x', 'private')]), B], o)
    awake = false; await x.run([A([...many, R(7, 'a/x', 'public')]), Bbad], o)
    awake = true; await x.run([A([...many, R(7, 'a/x', 'public')]), Bbad], o)
    expect(got.at(-1)).not.toContain('a/x')
  })
  it('forget refuses an organisation listed again but unreadable', async () => {
    const x = rig(); await x.run([A(many), B]); await x.run([A(many)]); await x.run([A(many), Bbad])
    expect(forgetOwner({ stateDir: join(x.d, 's'), snapshotDir: join(x.d, 'n'), guard: { dir: x.g, writing: true } }, 'b').ok).toBe(false)
  })
  it('forget still works on one really gone', async () => {
    const x = rig(); await x.run([A(many), B]); await x.run([A(many)])
    expect(forgetOwner({ stateDir: join(x.d, 's'), snapshotDir: join(x.d, 'n'), guard: { dir: x.g, writing: true } }, 'b').ok).toBe(true)
  })
  it('lock seen across language settings', () => {
    const x = rig()
    const was = process.env['LC_ALL']
    try { for (const [w, r] of [['C', 'en_AU.UTF-8'], ['en_AU.UTF-8', 'C'], ['C', 'th_TH.UTF-8']]) {
      process.env['LC_ALL'] = w
      const release = takeLock(join(x.d, 'l'))!
      process.env['LC_ALL'] = r
      expect.soft(lockHeld(join(x.d, 'l'))).toBe(true)
      release()
    } } finally { if (was === undefined) delete process.env['LC_ALL']; else process.env['LC_ALL'] = was }
  })
})

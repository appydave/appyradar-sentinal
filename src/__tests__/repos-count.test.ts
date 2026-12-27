import { describe, it, expect } from 'vitest'
import { mkdtempSync, statSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runCount, type CountDeps } from '../collect/repos/count.js'
import type { MacScan } from '../collect/repos/types.js'
import { repo } from './repos-helpers.js'

const clone = (folder: string, remote: string | null, extra = {}) => ({ folder, remote, branch: 'main', dirty: 0, unpushed: 0, worktrees: 0, unreadable: false, ...extra })
const scan: MacScan = { clones: [
  clone('~/dev/widget', 'git@github.com:acme-made-up/widget.git'),
  clone('~/dev/widget-two', 'https://github.com/Acme-Made-Up/Widget'),
  clone('~/dev/no-remote', null),
  clone('~/dev/lost', 'git@github.com:acme-made-up/renamed-away.git'),
  clone('~/dev/their', 'git@github.com:someone-else/x.git', { dirty: 2 }),
  clone('~/dev/shared', 'git@github.com:friend-made-up/shared.git'),
], searched: ['~/dev'], notSearched: [], unreadableFolders: [], listsAt: null }

const deps = (over: Partial<CountDeps> = {}): CountDeps => {
  const root = mkdtempSync(join(tmpdir(), 'count-'))
  return {
    stateDir: join(root, 'state'), snapshotDir: join(root, 'snapshots'),
    machines: [{ name: 'mac-a', host: 'mac-a' }],
    gather: async () => ({ orgsListed: true, problems: [], owners: [{ login: 'acme-made-up', kind: 'org', repos: [repo(1, 'acme-made-up/widget')] }], shared: [repo(9, 'friend-made-up/shared')] }),
    scan: async () => scan,
    ...over,
  }
}
const view = async (d: CountDeps) => { const r = await runCount(d); if (r.busy) throw new Error('busy'); return r.view }

describe('the count', () => {
  it('joins clones; both folders of one repo; Mac-only, shared and other people', async () => {
    const v = await view(deps())
    expect(v.repos[0]!.clones.map(c => c.folder)).toEqual(['~/dev/widget', '~/dev/widget-two'])
    expect(v.macOnly.map(c => c.folder)).toEqual(['~/dev/no-remote', '~/dev/lost'])
    expect(v.shared[0]!.clones).toHaveLength(1)
    expect(v.others).toEqual({ count: 1, unsavedOrUnpushed: 1 })
  })

  it('a sleeping Mac keeps its last rows with their date and the count says so', async () => {
    const d = deps({ now: () => new Date('2026-01-01T00:00:00Z') })
    await view(d)
    const v = await view({ ...d, now: () => new Date('2026-01-02T00:00:00Z'), scan: async () => { throw new Error('asleep') } })
    expect(v.repos[0]!.clones).toHaveLength(2)
    expect(v.repos[0]!.clones[0]!.asOf).toBe('2026-01-01T00:00:00.000Z')
    expect(v.complete).toBe(false)
    expect(v.problems.join()).toContain('mac-a')
  })

  it('two counts started together: one runs, one is told it is busy', async () => {
    const d = deps()
    const slow = { ...d, scan: async () => { await new Promise(r => setTimeout(r, 50)); return scan } }
    const [a, b] = await Promise.all([runCount(slow), runCount(slow)])
    expect([a.busy, b.busy].sort()).toEqual([false, true])
    expect((await runCount(slow)).busy).toBe(false)
  })

  it('takes over a lock left by a dead process', async () => {
    const d = deps(); await view(d)
    writeFileSync(join(d.stateDir, 'repos.lock'), JSON.stringify({ pid: 999999, started: 'x' }))
    expect((await runCount(d)).busy).toBe(false)
  })

  it('files with private names are 0600', async () => {
    const d = deps(); await view(d)
    for (const f of [join(d.stateDir, 'repos-state.json'), join(d.snapshotDir, 'repos-latest.json')]) expect(statSync(f).mode & 0o777).toBe(0o600)
  })

  it('first run compares with the private list in the guard folder, without writing it', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'g-'))
    writeFileSync(join(dir, 'private-repos.txt'), 'acme-made-up/widget\n')
    const v = await view(deps({ guard: { dir, writing: false }, gather: async () => ({ orgsListed: true, problems: [], owners: [{ login: 'acme-made-up', kind: 'org', repos: [repo(1, 'acme-made-up/widget', 'public')] }] }) }))
    expect(v.changes.map(c => c.kind)).toEqual(['became-public'])
    expect(readFileSync(join(dir, 'private-repos.txt'), 'utf8')).toBe('acme-made-up/widget\n')
  })
})

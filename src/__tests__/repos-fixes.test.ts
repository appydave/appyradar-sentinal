import { describe, it, expect } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { runCount, forgetOwner, type CountDeps } from '../collect/repos/count.js'
import { gatherGitHub } from '../collect/repos/github.js'
import { formatAnswer } from '../access/query/repos.js'
import { repo } from './repos-helpers.js'

const answer = (...logins: string[]) => async () => ({
  orgsListed: true, problems: [],
  owners: logins.map((login, i) => ({ login, kind: 'org' as const, repos: [repo(i + 1, `${login}/a`)] })),
})
const emptyScan = async () => ({ clones: [], searched: [], notSearched: [], unreadableFolders: [], listsAt: null })
const setup = (writing = false) => {
  const root = mkdtempSync(join(tmpdir(), 'fix-'))
  const d: CountDeps = { stateDir: join(root, 'state'), snapshotDir: join(root, 'snap'), machines: [], scan: emptyScan,
    gather: answer('acme-made-up', 'left-made-up'), guard: { dir: root, writing } }
  return { root, d }
}
const count = async (d: CountDeps) => { const r = await runCount(d); if (r.busy) throw new Error('busy'); return r.view }

describe('forgetting an organisation that was left', () => {
  it('removes its rows, writes no "gone" lines, and the next count is complete', async () => {
    const { d } = setup()
    await count(d)
    const after = await count({ ...d, gather: answer('acme-made-up') })
    expect(after.complete).toBe(false)
    expect(after.problems.join()).toContain('bin/radar-repos --forget left-made-up')
    const said = forgetOwner(d, 'Left-Made-Up')
    expect(said).toMatchObject({ ok: true })
    expect(said.message).toContain('1 repo')
    const view = JSON.parse(readFileSync(join(d.snapshotDir, 'repos-latest.json'), 'utf8'))
    expect(view.repos.map((r: any) => r.owner)).toEqual(['acme-made-up'])
    expect(view.complete).toBe(true)
    const next = await count({ ...d, gather: answer('acme-made-up') })
    expect(next.complete).toBe(true)
    expect(next.changes).toEqual([])
  })

  it('refuses an organisation that is still listed, or unknown', async () => {
    const { d } = setup()
    await count(d)
    expect(forgetOwner(d, 'left-made-up').ok).toBe(false)
    expect(forgetOwner(d, 'nobody-made-up').ok).toBe(false)
  })

  it('takes its names off the lists when writing is on, so the fifth rule does not keep them blocked', async () => {
    const { root, d } = setup(true)
    await count(d)
    await count({ ...d, gather: answer('acme-made-up') })
    forgetOwner(d, 'left-made-up')
    expect(readFileSync(join(root, 'private-repos.txt'), 'utf8')).toBe('acme-made-up/a\n')
  })

  it('leaves the lists alone when writing is off', async () => {
    const { root, d } = setup()
    writeFileSync(join(root, 'private-repos.txt'), 'left-made-up/a\n')
    await count(d)
    await count({ ...d, gather: answer('acme-made-up') })
    forgetOwner(d, 'left-made-up')
    expect(readFileSync(join(root, 'private-repos.txt'), 'utf8')).toBe('left-made-up/a\n')
  })
})

describe('words', () => {
  it('says how many owners are being asked', async () => {
    const said: string[] = []
    await gatherGitHub(async args => ({ ok: true, stderr: '', stdout: args.includes('user') ? 'me-made-up' : args.join(' ').includes('user/orgs') ? 'o1-made-up\no2-made-up' : '' }), s => said.push(s))
    expect(said.at(-1)).toBe('Asking GitHub: 3 of 3 (2 organisations and you)')
  })
  it('uses the singular in the short answer', () => {
    const clone = { machine: 'm', folder: '~/x', remote: null, branch: 'main', dirty: 1, unpushed: 0, worktrees: 0, unreadable: false }
    const text = formatAnswer({
      countedAt: '2026-01-01T00:00:00.000Z', complete: true, problems: [], owners: [{ login: 'a', kind: 'org' }],
      repos: [{ ...repo(1, 'a/b'), owner: 'a', name: 'b', clones: [clone] }], shared: [], macOnly: [{ ...clone, why: 'not on GitHub, only on this Mac' }],
      others: { count: 0, unsavedOrUnpushed: 0 }, macs: [], changes: [], guard: { writing: false, message: '', differ: { private: 0, public: 0 } },
    })
    expect(text).toContain('1 organisation, 1 repo,')
    expect(text).toContain('1 folder on a Mac only, 1 repo with unsaved or unpushed work')
  })
})

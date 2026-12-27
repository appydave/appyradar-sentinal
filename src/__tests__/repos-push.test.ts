import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, statSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pushLists } from '../collect/repos/live.js'
import { runCount } from '../collect/repos/count.js'
import { repo } from './repos-helpers.js'

// a stand-in `ssh` that runs the command here, with another folder as its home
const root = mkdtempSync(join(tmpdir(), 'push-'))
const there = join(root, 'other-mac'), local = join(root, 'lists')
const saved = { PATH: process.env['PATH'], HOME: process.env['HOME'] }
beforeAll(() => {
  mkdirSync(join(root, 'bin'), { recursive: true }); mkdirSync(there); mkdirSync(local)
  writeFileSync(join(root, 'bin/ssh'), `#!/bin/bash\nHOME='${there}' exec bash -c "\${@: -1}"\n`)
  chmodSync(join(root, 'bin/ssh'), 0o755)
  process.env['PATH'] = `${join(root, 'bin')}:${saved.PATH}`
  process.env['HOME'] = root
})
afterAll(() => { Object.assign(process.env, saved) })

describe('the lists on the other Macs', () => {
  it('copies both, whole, 0600, leaving no .new behind', async () => {
    writeFileSync(join(local, 'private-repos.txt'), 'acme-made-up/a\nacme-made-up/b\n')
    writeFileSync(join(local, 'public-repos.txt'), 'acme-made-up/c\n')
    expect(await pushLists({ name: 'other', host: 'other-mac-made-up' }, local)).toBe(true)
    expect(readFileSync(join(there, 'lists/private-repos.txt'), 'utf8')).toBe('acme-made-up/a\nacme-made-up/b\n')
    expect(statSync(join(there, 'lists/private-repos.txt')).mode & 0o777).toBe(0o600)
    expect(readdirSync(join(there, 'lists')).sort()).toEqual(['private-repos.txt', 'public-repos.txt'])
  })

  it('a public repo comes off and is copied on, even with another owner failing', async () => {
    writeFileSync(join(local, 'private-repos.txt'), 'acme-made-up/leaky\nzeta-made-up/x\n')
    const pushed: string[] = []
    const r = await runCount({
      stateDir: join(root, 'state'), snapshotDir: join(root, 'snap'), machines: [{ name: 'other', host: 'other-mac-made-up' }],
      gather: async () => ({ orgsListed: true, problems: [], owners: [
        { login: 'acme-made-up', kind: 'org', repos: [repo(1, 'acme-made-up/leaky', 'public')] },
        { login: 'zeta-made-up', kind: 'org', error: 'HTTP 502' },
      ] }),
      scan: async () => ({ clones: [], searched: [], notSearched: [], unreadableFolders: [], listsAt: null }),
      guard: { dir: local, writing: true, push: async m => { pushed.push(m.name); return pushLists(m, local) } },
    })
    expect(r.busy).toBe(false)
    expect(pushed).toEqual(['other'])
    expect(readFileSync(join(there, 'lists/private-repos.txt'), 'utf8')).toBe('zeta-made-up/x\n')
  })
})

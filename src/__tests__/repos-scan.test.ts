import { describe, it, expect } from 'vitest'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { run } from '../collect/repos/ssh-run.js'
import { parseScan, scanScript } from '../collect/repos/mac-scan.js'
import { repoKey, stripCredentials } from '../collect/repos/remote.js'

// A git hook sets GIT_DIR. Left in place, `git init` and `commit` below would run
// against the real repository instead of the throwaway folders.
for (const k of Object.keys(process.env)) if (k.startsWith('GIT_')) delete process.env[k]

describe('remote matching', () => {
  it.each([
    'git@github.com:Acme-Made-Up/Widget.git', 'https://github.com/acme-made-up/widget',
    'ssh://git@github.com/acme-made-up/widget.git', 'ssh://git@ssh.github.com:443/acme-made-up/widget',
    'git@github.com-work:acme-made-up/widget.git', 'https://GitHub.com/acme-made-up/widget.git/',
  ])('%s', remote => expect(repoKey(remote)).toBe('acme-made-up/widget'))

  it.each(['git@gitlab.example:acme-made-up/widget.git', 'https://github.com.evil.example/acme-made-up/widget', '/Volumes/x/github.com/acme-made-up/widget'])
    ('is not GitHub: %s', remote => expect(repoKey(remote)).toBeNull())

  it('drops a password or token held in a remote address', () => {
    expect(stripCredentials('https://someone:s3cretvalue@github.com/acme-made-up/widget')).toBe('https://github.com/acme-made-up/widget')
  })
})

describe('the ssh call', () => {
  it('a hang ends at the time limit and says so', async () => {
    const r = await run('sleep', ['5'], { timeoutMs: 200 })
    expect(r.ok).toBe(false)
    expect(r.error).toMatch(/time limit/)
  }, 3000)

  it('a failing command is not ok and keeps stderr', async () => {
    const r = await run('bash', ['-c', 'echo nope >&2; exit 3'], { timeoutMs: 2000 })
    expect(r.ok).toBe(false)
    expect(r.stderr).toContain('nope')
  })
})

const rec = (folder: string) => ['C', folder, 'git@github.com:acme-made-up/widget.git', 'main', '0', '0', 'ok', '0'].join('\x1f')

describe('reading a Mac answer', () => {
  it('cut-off output is refused: no END line', () => {
    expect(() => parseScan(rec('~/a') + '\n')).toThrow(/cut off/)
  })
  it('cut-off output is refused: wrong number', () => {
    expect(() => parseScan(rec('~/a') + '\nEND 2\n')).toThrow(/cut off/)
  })
  it('a repo git cannot read is "could not read", never clean', () => {
    const raw = ['C', '~/a', '', '', '', '', 'err', '0'].join('\x1f') + '\nEND 1\n'
    expect(parseScan(raw).clones[0]!.unreadable).toBe(true)
  })
})

describe('the script on real folders', () => {
  const home = mkdtempSync(join(tmpdir(), 'scan-'))
  const git = (cwd: string, ...a: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'init.defaultBranch=main', ...a], { cwd, stdio: 'pipe' })
  const mk = (rel: string, remote?: string) => {
    const dir = join(home, rel); mkdirSync(dir, { recursive: true }); git(dir, 'init')
    writeFileSync(join(dir, 'f'), '1'); git(dir, 'add', 'f'); git(dir, 'commit', '-m', 'x')
    if (remote) git(dir, 'remote', 'add', 'origin', remote)
    return dir
  }
  const deep = mk('dev/a/b/c/d/e/deep', 'https://u:s3cretvalue@github.com/acme-made-up/deep.git')
  git(deep, 'worktree', 'add', join(home, 'dev/deep-wt'), '-b', 'side'); writeFileSync(join(home, 'dev/deep-wt/new'), '1')
  mk('loose/<img src=x onerror=alert(1)>')
  mk('dev/upstream/theirs', 'https://github.com/someone-else/theirs.git')
  mk('dev/upstream/mine', 'https://github.com/acme-made-up/mine.git')
  mk('dev/x/node_modules/dep'); mk('Library/hidden'); mk('Pictures/p'); mk('Music/m'); mk('Movies/v')
  mkdirSync(join(home, 'dev/cache'), { recursive: true }); writeFileSync(join(home, 'dev/cache/.git'), '')
  const broken = mk('dev/broken'); writeFileSync(join(broken, '.git/HEAD'), 'garbage')

  it('finds deep and loose clones, counts worktrees under the clone, filters upstream', async () => {
    const r = await run('bash', ['-s'], { input: scanScript({ owners: ['acme-made-up'], guardDir: join(home, 'none') }), timeoutMs: 30_000, env: { ...process.env, HOME: home } })
    expect(r.ok).toBe(true)
    expect(r.stdout).not.toContain('s3cretvalue')
    const clones = parseScan(r.stdout).clones
    expect(clones.map(c => c.folder).sort()).toEqual(['~/dev/a/b/c/d/e/deep', '~/dev/broken', '~/dev/upstream/mine', '~/loose/<img src=x onerror=alert(1)>'])
    expect(clones.find(c => c.folder.endsWith('deep'))).toMatchObject({ worktrees: 1, dirty: 1, unpushed: 1, unreadable: false })
    expect(clones.find(c => c.folder.endsWith('broken'))!.unreadable).toBe(true)
  }, 40_000)

  it('names what it does not search', async () => {
    const r = await run('bash', ['-s'], { input: scanScript({ owners: [], guardDir: join(home, 'none') }), timeoutMs: 30_000, env: { ...process.env, HOME: home } })
    expect(parseScan(r.stdout).notSearched.join()).toMatch(/Pictures.*Music.*Movies/)
  }, 40_000)

  it('ignores a GIT_DIR it inherits', async () => {
    const decoy = mkdtempSync(join(tmpdir(), 'decoy-'))
    git(decoy, 'init')
    const env = { ...process.env, HOME: home, GIT_DIR: join(decoy, '.git'), GIT_WORK_TREE: decoy }
    const r = await run('bash', ['-s'], { input: scanScript({ owners: ['acme-made-up'], guardDir: join(home, 'none') }), timeoutMs: 30_000, env })
    expect(parseScan(r.stdout).clones.find(c => c.folder.endsWith('deep'))).toMatchObject({ dirty: 1, unpushed: 1 })
  }, 40_000)

  it('is read only and cannot download', () => {
    const s = scanScript({ owners: [], guardDir: '/x' })
    for (const must of ['--no-optional-locks', 'GIT_NO_LAZY_FETCH=1', 'GIT_TERMINAL_PROMPT=0', 'GIT_ALLOW_PROTOCOL=', 'core.fsmonitor=false', '-P 4']) expect(s).toContain(must)
    expect(s).not.toMatch(/git [^\n]*\b(fetch|pull|push|gc)\b/)
  })
})

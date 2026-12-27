import { describe, it, expect, beforeEach } from 'vitest'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { updateGuardLists } from '../collect/repos/guard-lists.js'
import { repo } from './repos-helpers.js'

let dir: string
const priv = () => readFileSync(join(dir, 'private-repos.txt'), 'utf8')
const pub = () => readFileSync(join(dir, 'public-repos.txt'), 'utf8')
const seed = (p: string[], q: string[] = []) => {
  writeFileSync(join(dir, 'private-repos.txt'), p.map(x => x + '\n').join(''))
  writeFileSync(join(dir, 'public-repos.txt'), q.map(x => x + '\n').join(''))
}
const many = (n: number) => Array.from({ length: n }, (_, i) => repo(i + 1, `acme-made-up/r${String(i).padStart(2, '0')}`))
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'guard-')) })

describe('push-guard lists', () => {
  it('writes sorted names; internal goes on neither; mode 0600', () => {
    updateGuardLists({ dir, writing: true, complete: true, repos: [repo(1, 'acme-made-up/b'), repo(2, 'Acme-Made-Up/a'), repo(3, 'acme-made-up/c', 'public'), repo(4, 'acme-made-up/d', 'internal')] })
    expect(priv()).toBe('Acme-Made-Up/a\nacme-made-up/b\n')
    expect(pub()).toBe('acme-made-up/c\n')
    expect(statSync(join(dir, 'private-repos.txt')).mode & 0o777).toBe(0o600)
  })

  it('switched off: writes nothing and says how far the lists disagree', () => {
    seed(['acme-made-up/b', 'acme-made-up/old'])
    const s = updateGuardLists({ dir, writing: false, complete: true, repos: [repo(1, 'acme-made-up/b', 'public'), repo(2, 'acme-made-up/new')] })
    expect(priv()).toBe('acme-made-up/b\nacme-made-up/old\n')
    expect(s.differ).toEqual({ private: 3, public: 1 })
  })

  it('an incomplete count never replaces the lists', () => {
    seed(['acme-made-up/kept'])
    updateGuardLists({ dir, writing: true, complete: false, repos: [repo(1, 'acme-made-up/b')] })
    expect(priv()).toBe('acme-made-up/kept\n')
  })

  it('a repo seen public comes off the private list even when another owner failed', () => {
    seed(['acme-made-up/leaky', 'zeta-made-up/unanswered'])
    updateGuardLists({ dir, writing: true, complete: false, repos: [repo(1, 'Acme-Made-Up/Leaky', 'public')] })
    expect(priv()).toBe('zeta-made-up/unanswered\n')
  })

  it('never writes an empty private list over a good one', () => {
    seed(['acme-made-up/a'])
    updateGuardLists({ dir, writing: true, complete: true, repos: [] })
    expect(priv()).toBe('acme-made-up/a\n')
  })

  it('holds back when more than a fifth vanished, but still removes the public one', () => {
    const rows = many(10)
    seed(rows.map(r => r.fullName))
    const now = [...rows.slice(0, 6), { ...rows[6]!, visibility: 'public' as const }]
    const s = updateGuardLists({ dir, writing: true, complete: true, repos: now })
    expect(priv().trim().split('\n')).toHaveLength(9)
    expect(priv()).not.toContain(rows[6]!.fullName + '\n')
    expect(s.message).toMatch(/fifth/)
  })

  it('repos that only changed from private to public do not count towards the fifth', () => {
    const rows = many(10)
    seed(rows.map(r => r.fullName))
    updateGuardLists({ dir, writing: true, complete: true, repos: rows.map((r, i) => i < 5 ? { ...r, visibility: 'public' as const } : r) })
    expect(priv().trim().split('\n')).toHaveLength(5)
    expect(pub().trim().split('\n')).toHaveLength(5)
  })

  it('leaves no temporary file behind', () => {
    updateGuardLists({ dir, writing: true, complete: true, repos: many(2) })
    expect(existsSync(join(dir, `private-repos.txt.tmp-${process.pid}`))).toBe(false)
  })
})

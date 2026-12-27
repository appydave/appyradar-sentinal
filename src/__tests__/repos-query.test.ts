import { describe, it, expect } from 'vitest'
import { formatAnswer } from '../access/query/repos.js'
import { isCountDue, loadRepoConfig } from '../collect/repos/live.js'

describe('the short answer and the settings', () => {
  it('always says when the count was made and what was incomplete', () => {
    const text = formatAnswer({
      countedAt: '2026-01-01T00:00:00.000Z', complete: false, problems: ['acme-made-up: could not be read'],
      owners: [], repos: [], shared: [], macOnly: [], others: { count: 0, unsavedOrUnpushed: 0 }, macs: [], changes: [],
      guard: { writing: false, message: '', differ: { private: 0, public: 0 } },
    }, { public: true }, new Date('2026-01-02T00:00:00Z'))
    expect(text).toContain('Counted 2026-01-01T00:00:00.000Z (more than 12 hours old) (INCOMPLETE)')
    expect(text).toContain('! acme-made-up: could not be read')
  })
  it('searches no Mac and writes no list until told to', () => {
    const c = loadRepoConfig('/nonexistent/sentinel.config.json')
    expect(c.repoMachines).toEqual([])
    expect(c.repoGuardLists).toBe(false)
    expect(c.repoPagePort).toBe(7260)
  })
  it('is due every 12 hours', () => {
    const now = new Date('2026-01-02T00:00:00Z')
    expect(isCountDue(undefined, 12, now)).toBe(true)
    expect(isCountDue('2026-01-01T13:00:00Z', 12, now)).toBe(false)
    expect(isCountDue('2026-01-01T11:00:00Z', 12, now)).toBe(true)
  })
})

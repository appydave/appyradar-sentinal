import { describe, it, expect } from 'vitest'
import { applyGather, emptyState } from '../collect/repos/history.js'
import type { GhRepo, GitHubGather, OwnerAnswer } from '../collect/repos/types.js'
import { repo } from './repos-helpers.js'

const org = (login: string, repos: GhRepo[]): OwnerAnswer => ({ login, kind: 'org', repos })
const failed = (login: string): OwnerAnswer => ({ login, kind: 'org', error: 'HTTP 502' })
const gathered = (...owners: OwnerAnswer[]): GitHubGather => ({ owners, orgsListed: true, problems: [] })

const first = () => applyGather(emptyState(), gathered(
  org('acme-made-up', [repo(1, 'acme-made-up/widget'), repo(2, 'acme-made-up/gadget', 'public')]),
  org('zeta-made-up', [repo(3, 'zeta-made-up/thing')]),
), 'T1').state

describe('what changed', () => {
  it('a switched repo became public', () => {
    const r = applyGather(first(), gathered(
      org('acme-made-up', [repo(1, 'acme-made-up/widget', 'public'), repo(2, 'acme-made-up/gadget', 'public')]),
      org('zeta-made-up', [repo(3, 'zeta-made-up/thing')]),
    ), 'T2')
    expect(r.events).toEqual([{ at: 'T2', kind: 'became-public', id: 1, repo: 'acme-made-up/widget' }])
  })

  it('new AND public is its own kind', () => {
    const r = applyGather(first(), gathered(
      org('acme-made-up', [repo(1, 'acme-made-up/widget'), repo(2, 'acme-made-up/gadget', 'public'), repo(9, 'acme-made-up/fresh', 'public')]),
      org('zeta-made-up', [repo(3, 'zeta-made-up/thing')]),
    ), 'T2')
    expect(r.events.map(e => e.kind)).toEqual(['new-public'])
  })

  it('knows a repo by id: a rename or move is not one gone and one new', () => {
    const r = applyGather(first(), gathered(
      org('acme-made-up', [repo(2, 'acme-made-up/gadget', 'public')]),
      org('zeta-made-up', [repo(3, 'zeta-made-up/thing'), repo(1, 'zeta-made-up/widget-2')]),
    ), 'T2')
    expect(r.events).toEqual([{ at: 'T2', kind: 'renamed', id: 1, repo: 'zeta-made-up/widget-2', from: 'acme-made-up/widget' }])
  })

  it('first run: a name on the private list that GitHub calls public is newly public', () => {
    const state = { ...emptyState(), firstPrivate: ['Acme-Made-Up/Widget'] }
    const r = applyGather(state, gathered(org('acme-made-up', [repo(1, 'acme-made-up/widget', 'public'), repo(2, 'acme-made-up/gadget', 'public')])), 'T1')
    expect(r.events).toEqual([{ at: 'T1', kind: 'became-public', id: 1, repo: 'acme-made-up/widget' }])
  })

  it('a failed owner keeps its rows with their date and reports nothing gone; the count is incomplete', () => {
    const r = applyGather(first(), gathered(
      failed('acme-made-up'),
      org('zeta-made-up', [repo(3, 'zeta-made-up/thing', 'public')]),
    ), 'T2')
    expect(r.complete).toBe(false)
    expect(r.state.owners['acme-made-up']!.at).toBe('T1')
    expect(r.state.owners['acme-made-up']!.repos).toHaveLength(2)
    expect(r.events.map(e => e.kind)).toEqual(['became-public'])
    expect(r.problems.join()).toContain('acme-made-up')
  })

  it('an owner that keeps failing never hides what changed there since its own last answer', () => {
    const second = applyGather(first(), gathered(failed('acme-made-up'), org('zeta-made-up', [repo(3, 'zeta-made-up/thing')])), 'T2').state
    const r = applyGather(second, gathered(
      org('acme-made-up', [repo(1, 'acme-made-up/widget', 'public'), repo(2, 'acme-made-up/gadget', 'public')]),
      org('zeta-made-up', [repo(3, 'zeta-made-up/thing')]),
    ), 'T3')
    expect(r.events.map(e => [e.kind, e.repo])).toEqual([['became-public', 'acme-made-up/widget']])
  })

  it('an organisation that is no longer listed keeps its rows; nothing is "gone"', () => {
    const r = applyGather(first(), gathered(org('zeta-made-up', [repo(3, 'zeta-made-up/thing')])), 'T2')
    expect(r.events).toEqual([])
    expect(r.complete).toBe(false)
    expect(r.notes['acme-made-up']).toBe('organisation no longer listed')
    expect(r.state.owners['acme-made-up']!.repos).toHaveLength(2)
  })

  it('an owner that failed on the very first run is compared by name, not reported as new', () => {
    const state = { ...emptyState(), firstPrivate: ['acme-made-up/widget'] }
    const one = applyGather(state, gathered(failed('acme-made-up'), org('zeta-made-up', [])), 'T1').state
    const r = applyGather(one, gathered(org('acme-made-up', [repo(1, 'acme-made-up/widget', 'public'), repo(2, 'acme-made-up/gadget')]), org('zeta-made-up', [])), 'T2')
    expect(r.events.map(e => e.kind)).toEqual(['became-public'])
  })
})

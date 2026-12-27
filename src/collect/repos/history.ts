/**
 * What changed. Each owner is compared with its own last good answer, and a
 * repository is known by GitHub's id, so a failing organisation or a rename
 * never hides or invents a change.
 */
import type { ChangeEvent, GhRepo, GitHubGather, RepoState } from './types.js'

const KEEP_CHANGES = 500

export function emptyState(): RepoState {
  return { orgsListedOnce: false, firstPrivate: [], owners: {}, shared: { at: null, repos: [] }, macs: {}, changes: [] }
}

export function day(iso: string | null): string {
  return iso ? iso.slice(0, 16).replace('T', ' ') + ' UTC' : 'never'
}

export function applyGather(state: RepoState, gather: GitHubGather, at: string) {
  const problems = [...gather.problems]
  const notes: Record<string, string> = {}
  const events: ChangeEvent[] = []
  let complete = gather.orgsListed

  const before = new Map<number, GhRepo>()
  for (const o of Object.values(state.owners)) for (const r of o.repos) before.set(r.id, r)
  const answered = gather.owners.filter(o => o.repos)
  const freshIds = new Set(answered.flatMap(o => o.repos!.map(r => r.id)))
  const firstPrivate = new Set(state.firstPrivate.map(n => n.toLowerCase()))

  for (const owner of answered) {
    const prior = state.owners[owner.login]
    // Never answered before: on the first counts there is nothing to call "new".
    const firstLook = !prior?.at && (!!prior || !state.orgsListedOnce)
    for (const r of owner.repos!) {
      const event = (kind: ChangeEvent['kind'], from?: string) =>
        events.push({ at, kind, id: r.id, repo: r.fullName, ...(from ? { from } : {}) })
      const prev = before.get(r.id)
      if (prev) {
        if (prev.fullName.toLowerCase() !== r.fullName.toLowerCase()) event('renamed', prev.fullName)
        if (prev.visibility !== 'public' && r.visibility === 'public') event('became-public')
        if (prev.visibility === 'public' && r.visibility !== 'public') event('became-private')
      } else if (firstLook) {
        if (r.visibility === 'public' && firstPrivate.has(r.fullName.toLowerCase())) event('became-public')
      } else {
        event(r.visibility === 'public' ? 'new-public' : 'new')
      }
    }
    for (const prev of prior?.repos ?? []) {
      if (!freshIds.has(prev.id)) events.push({ at, kind: 'gone', id: prev.id, repo: prev.fullName })
    }
  }

  const owners: RepoState['owners'] = {}
  for (const [login, o] of Object.entries(state.owners)) {
    // rows that turned up under another owner have moved
    owners[login] = { ...o, repos: o.repos.filter(r => !freshIds.has(r.id)) }
    if (gather.orgsListed && o.kind === 'org' && !gather.owners.some(a => a.login === login)) {
      notes[login] = 'organisation no longer listed'
      owners[login]!.unlisted = true
      problems.push(`${login}: organisation no longer listed; showing its rows from ${day(o.at)}. If you have left it, run: bin/radar-repos --forget ${login}`)
      complete = false
    }
  }
  for (const a of gather.owners) {
    if (a.repos) {
      owners[a.login] = { kind: a.kind, at, repos: a.repos }
    } else {
      owners[a.login] ??= { kind: a.kind, at: null, repos: [] }
      delete owners[a.login]!.unlisted   // GitHub lists it again: --forget must refuse it
      notes[a.login] = 'could not be read'
      const had = owners[a.login]!.at
      problems.push(`${a.login}: could not be read (${a.error}); ${had ? `showing its rows from ${day(had)}` : 'no earlier rows'}`)
      complete = false
    }
  }

  return {
    state: {
      ...state,
      orgsListedOnce: state.orgsListedOnce || gather.orgsListed,
      owners,
      shared: gather.shared ? { at, repos: gather.shared } : state.shared,
      changes: [...events, ...state.changes].slice(0, KEEP_CHANGES),
    },
    events, problems, notes, complete,
  }
}

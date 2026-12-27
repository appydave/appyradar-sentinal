/** One whole count: ask GitHub, look through the Macs, compare, join, save. */
import { join } from 'node:path'
import { dropOwnerFromLists, updateGuardLists, PRIVATE_LIST } from './guard-lists.js'
import { applyGather, day, emptyState } from './history.js'
import { joinRepos, type Registry } from './join.js'
import { takeLock } from './lock.js'
import { readJson, readLines, writePrivateFile } from './store.js'
import type { GitHubGather, MacScan, MacSummary, RepoMachine, RepoState, RepoView } from './types.js'

export interface CountDeps {
  stateDir: string
  snapshotDir: string
  machines: RepoMachine[]
  gather: (progress: (s: string) => void) => Promise<GitHubGather>
  scan: (machine: RepoMachine, owners: string[]) => Promise<MacScan>
  guard?: { dir: string; writing: boolean; push?: (machine: RepoMachine) => Promise<boolean> }
  registry?: Registry
  progress?: (s: string) => void
  now?: () => Date
}

export const statePath  = (stateDir: string) => join(stateDir, 'repos-state.json')
export const viewPath   = (snapshotDir: string) => join(snapshotDir, 'repos-latest.json')
export const lockPath   = (stateDir: string) => join(stateDir, 'repos.lock')

export async function runCount(d: CountDeps): Promise<{ busy: true } | { busy: false; view: RepoView }> {
  const release = takeLock(lockPath(d.stateDir))
  if (!release) return { busy: true }
  try {
    return { busy: false, view: await count(d) }
  } finally {
    release()
  }
}

async function count(d: CountDeps): Promise<RepoView> {
  const at = (d.now?.() ?? new Date()).toISOString()
  const progress = d.progress ?? (() => {})

  const saved = readJson<RepoState>(statePath(d.stateDir))
  const start = saved ?? { ...emptyState(), firstPrivate: d.guard ? readLines(join(d.guard.dir, PRIVATE_LIST)) : [] }

  const gathered = applyGather(start, await d.gather(progress), at)
  const state = gathered.state
  const problems = [...gathered.problems]

  progress(`Looking on ${d.machines.length} ${d.machines.length === 1 ? 'Mac' : 'Macs'}`)
  const owners = Object.keys(state.owners)
  const macs: RepoState['macs'] = {}
  const summaries: MacSummary[] = []
  const stale = new Set<string>()
  await Promise.all(d.machines.map(async (m, i) => {
    const began = Date.now()
    let problem: string | undefined
    try {
      macs[m.name] = { at, scan: await d.scan(m, owners) }
    } catch (e: any) {
      const last = state.macs[m.name]
      problem = String(e.message ?? e)
      if (last) { macs[m.name] = last; stale.add(m.name) }
      problems.push(`${m.name}: could not be searched (${problem}); ${last ? `showing what was there on ${day(last.at)}` : 'never searched, so its clones are missing'}`)
    }
    const mac = macs[m.name]
    summaries[i] = {
      name: m.name, at: mac?.at ?? null, problem,
      tookSeconds: problem ? undefined : Math.round((Date.now() - began) / 100) / 10,
      clones: mac?.scan.clones.length ?? 0,
      searched: mac?.scan.searched ?? [],
      notSearched: mac?.scan.notSearched ?? [],
      unreadableFolders: mac?.scan.unreadableFolders ?? [],
      listsAt: mac?.scan.listsAt ?? null,
    }
    progress(`Looked on ${m.name}`)
  }))
  state.macs = macs

  const joined = joinRepos(state, { at, staleMacs: stale, registry: d.registry })

  const all = Object.values(state.owners).flatMap(o => o.repos)
  const publicIds = new Set(all.filter(r => r.visibility === 'public').map(r => r.id))
  const { wrote, ...guard } = updateGuardLists({
    dir:      d.guard?.dir ?? d.stateDir,
    repos:    all,
    oldPublicNames: state.changes.flatMap(c => (c.from && publicIds.has(c.id) ? [c.from] : [])),
    complete: gathered.complete,
    writing:  d.guard?.writing ?? false,
  })
  if (d.guard?.writing && d.guard.push) {
    const owed = new Set(state.listsOwed)   // a Mac that was asleep gets them on a later count
    for (const [i, m] of d.machines.entries()) {
      if (!wrote && !owed.has(m.name)) continue
      owed.add(m.name)
      if (summaries[i]!.problem) continue
      if (await d.guard.push(m)) { summaries[i]!.listsAt = at; owed.delete(m.name) }
      else problems.push(`${m.name}: the push guard's lists could not be copied there`)
    }
    state.listsOwed = [...owed]
  }

  const view: RepoView = {
    countedAt: at,
    complete:  gathered.complete && summaries.every(s => !s.problem),
    problems,
    owners: Object.entries(state.owners)
      .map(([login, o]) => ({
        login, kind: o.kind,
        ...(o.at && o.at !== at ? { asOf: o.at } : {}),
        ...(gathered.notes[login] ? { note: gathered.notes[login] } : {}),
      }))
      .sort((a, b) => a.login.localeCompare(b.login)),
    ...joined,
    macs: summaries,
    changes: state.changes,
    guard,
  }
  writePrivateFile(statePath(d.stateDir), JSON.stringify(state))
  writePrivateFile(viewPath(d.snapshotDir), JSON.stringify(view))
  return view
}

/**
 * Drops an organisation that is no longer listed: its rows go, with no "gone"
 * lines. Where the guard lists are written here, its names come off them too, or
 * the one-fifth rule could hold them for good.
 */
export function forgetOwner(
  d: Pick<CountDeps, 'stateDir' | 'snapshotDir' | 'guard'>,
  name: string,
): { ok: boolean; busy?: boolean; message: string } {
  const release = takeLock(lockPath(d.stateDir))
  if (!release) return { ok: false, busy: true, message: 'A count is running. Try again shortly.' }
  try {
    const state = readJson<RepoState>(statePath(d.stateDir))
    const found = Object.entries(state?.owners ?? {}).find(([l]) => l.toLowerCase() === name.toLowerCase())
    if (!state || !found) return { ok: false, message: `No organisation called ${name} in the last count.` }
    const [login, owner] = found
    if (!owner.unlisted) return { ok: false, message: `${login} is not marked "no longer listed", so nothing was removed.` }

    delete state.owners[login]
    if (d.guard?.writing) state.listsOwed = Object.keys(state.macs)
    writePrivateFile(statePath(d.stateDir), JSON.stringify(state))
    const taken = d.guard?.writing ? dropOwnerFromLists(d.guard.dir, login) : 0

    const view = readJson<RepoView>(viewPath(d.snapshotDir))
    if (view) {
      view.owners = view.owners.filter(o => o.login !== login)
      view.repos = view.repos.filter(r => r.owner.toLowerCase() !== login.toLowerCase())
      view.problems = view.problems.filter(p => !p.startsWith(`${login}: `))
      view.complete ||= view.problems.length === 0
      writePrivateFile(viewPath(d.snapshotDir), JSON.stringify(view))
    }
    const n = owner.repos.length
    return {
      ok: true,
      message: `Forgot ${login}: removed ${n} ${n === 1 ? 'repo' : 'repos'}` +
        (taken ? ` and took ${taken} ${taken === 1 ? 'name' : 'names'} off the push guard's lists` : '') +
        '. Run a count to refresh the rest.',
    }
  } finally {
    release()
  }
}

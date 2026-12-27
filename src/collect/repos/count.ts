/** One whole count: ask GitHub, look through the Macs, compare, join, save. */
import { join } from 'node:path'
import { updateGuardLists, PRIVATE_LIST } from './guard-lists.js'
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

  progress(`Looking on ${d.machines.length} Macs`)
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
      unreadableFolders: mac?.scan.unreadableFolders ?? [],
      listsAt: mac?.scan.listsAt ?? null,
    }
    progress(`Looked on ${m.name}`)
  }))
  state.macs = macs

  const joined = joinRepos(state, { at, staleMacs: stale, registry: d.registry })

  const { wrote, ...guard } = updateGuardLists({
    dir:      d.guard?.dir ?? d.stateDir,
    repos:    Object.values(state.owners).flatMap(o => o.repos),
    complete: gathered.complete,
    writing:  d.guard?.writing ?? false,
  })
  if (wrote && d.guard?.push) {
    for (const [i, m] of d.machines.entries()) {
      if (summaries[i]!.problem) continue
      if (await d.guard.push(m)) summaries[i]!.listsAt = at
      else problems.push(`${m.name}: the push guard's lists could not be copied there`)
    }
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

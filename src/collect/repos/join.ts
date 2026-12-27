/** Puts the clones on the Macs next to the repositories on GitHub. */
import { repoKey } from './remote.js'
import type { CloneOnMac, GhRepo, MacOnlyRow, RepoRow, RepoState } from './types.js'

export interface Registry {
  /** app key -> folder */
  apps: Array<{ name: string; path: string }>
  places: Array<{ name: string; path?: string; remote?: string }>
}

const tilde = (p: string) => p.replace(/^\/Users\/[^/]+/, '~').replace(/\/+$/, '')
/** The registered folder is the clone, or lives inside it. */
const within = (registered: string | undefined, folder: string) =>
  !!registered && (tilde(registered) === folder || tilde(registered).startsWith(folder + '/'))

export function joinRepos(
  state: RepoState,
  o: { at: string; staleMacs?: Set<string>; registry?: Registry },
) {
  const registry = o.registry ?? { apps: [], places: [] }
  const row = (r: GhRepo, asOf: string | null): RepoRow => {
    const [owner, name] = r.fullName.split('/') as [string, string]
    return { ...r, owner, name, ...(asOf && asOf !== o.at ? { asOf } : {}), clones: [] }
  }
  const repos = Object.values(state.owners).flatMap(w => w.repos.map(r => row(r, w.at)))
  const shared = state.shared.repos.map(r => row(r, state.shared.at))

  const byKey = new Map([...repos, ...shared].map(r => [r.fullName.toLowerCase(), r]))
  const byId = new Map(repos.map(r => [r.id, r]))
  for (const c of state.changes) {   // newest first: a clone may still use an old name
    const current = c.kind === 'renamed' ? byId.get(c.id) : undefined
    if (!current) continue
    current.renamedFrom ??= c.from
    const old = c.from!.toLowerCase()
    if (!byKey.has(old)) byKey.set(old, current)
  }

  const myOwners = new Set(Object.entries(state.owners).filter(([, w]) => w.at).map(([l]) => l.toLowerCase()))
  const macOnly: MacOnlyRow[] = []
  const others = { count: 0, unsavedOrUnpushed: 0 }

  for (const [machine, mac] of Object.entries(state.macs)) {
    for (const clone of mac.scan.clones) {
      const c: CloneOnMac = { ...clone, machine, ...(o.staleMacs?.has(machine) ? { asOf: mac.at } : {}) }
      const key = c.remote ? repoKey(c.remote) : null
      const found = key ? byKey.get(key) : undefined
      if (found) found.clones.push(c)
      else if (!c.remote) macOnly.push({ ...c, why: 'no remote' })
      else if (key && myOwners.has(key.split('/')[0]!)) macOnly.push({ ...c, why: 'not found under this name: renamed, deleted or no access' })
      else {
        others.count++
        if (c.dirty || c.unpushed) others.unsavedOrUnpushed++
      }
    }
  }

  const byPlace = (a: CloneOnMac, b: CloneOnMac) => a.machine.localeCompare(b.machine) || a.folder.localeCompare(b.folder)
  for (const r of [...repos, ...shared]) {
    r.clones.sort(byPlace)
    const folders = r.clones.map(c => c.folder)
    const key = r.fullName.toLowerCase()
    r.app = registry.apps.find(a => folders.some(f => within(a.path, f)))?.name
    r.place = registry.places.find(p => (p.remote && repoKey(p.remote) === key) || folders.some(f => within(p.path, f)))?.name
  }
  macOnly.sort((a, b) => Number(a.why !== 'no remote') - Number(b.why !== 'no remote') || byPlace(a, b))
  repos.sort((a, b) => a.fullName.localeCompare(b.fullName))
  return { repos, shared, macOnly, others }
}

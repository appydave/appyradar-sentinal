/** Shapes for the repositories view (GitHub joined to the clones on a few Macs). */

export type Visibility = 'public' | 'private' | 'internal'

export interface GhRepo {
  id: number
  fullName: string
  visibility: Visibility
  fork: boolean
  archived: boolean
  sizeKb: number
  pushedAt: string | null
  admin: boolean
}

/** One owner (the user or an organisation): its rows, or why they could not be read. */
export interface OwnerAnswer {
  login: string
  kind: 'user' | 'org'
  repos?: GhRepo[]
  error?: string
}

export interface GitHubGather {
  owners: OwnerAnswer[]
  /** False when `user/orgs` itself failed, so the list of owners is unknown. */
  orgsListed: boolean
  shared?: GhRepo[]
  problems: string[]
}

export interface Clone {
  folder: string            // ~/… form
  remote: string | null
  branch: string
  dirty: number
  unpushed: number
  worktrees: number
  unreadable: boolean
}

export interface MacScan {
  clones: Clone[]
  searched: string[]
  notSearched: string[]
  unreadableFolders: string[]
  /** When the push-guard lists on that Mac were last written; null = none there. */
  listsAt: string | null
}

export interface RepoMachine { name: string; host: string }

export interface ChangeEvent {
  at: string
  kind: 'became-public' | 'new-public' | 'became-private' | 'new' | 'gone' | 'renamed'
  id: number
  repo: string
  from?: string
}

export interface RepoState {
  orgsListedOnce: boolean
  /** Today's private list as it was before the very first count. */
  firstPrivate: string[]
  owners: Record<string, { kind: 'user' | 'org'; at: string | null; repos: GhRepo[]; unlisted?: boolean }>
  shared: { at: string | null; repos: GhRepo[] }
  macs: Record<string, { at: string; scan: MacScan }>
  changes: ChangeEvent[]
  /** Macs that were not reached when the guard lists last changed. */
  listsOwed?: string[]
}

export interface CloneOnMac extends Clone {
  machine: string
  /** Set when these rows are from an earlier count. */
  asOf?: string
}

export interface RepoRow extends GhRepo {
  owner: string
  name: string
  /** Set when the row is the owner's last good answer, not today's. */
  asOf?: string
  renamedFrom?: string
  clones: CloneOnMac[]
  app?: string
  place?: string
}

export interface MacOnlyRow extends CloneOnMac {
  why: 'not on GitHub, only on this Mac' | 'not found under this name: renamed, deleted or no access'
}

export interface OwnerSummary {
  login: string
  kind: 'user' | 'org'
  asOf?: string
  note?: string
}

export interface MacSummary {
  name: string
  at: string | null
  problem?: string
  tookSeconds?: number
  clones: number
  searched: string[]
  notSearched: string[]
  unreadableFolders: string[]
  listsAt: string | null
}

export interface GuardStatus {
  writing: boolean
  message: string
  /** How many names on the lists disagree with this count. */
  differ: { private: number; public: number }
}

export interface RepoView {
  countedAt: string
  complete: boolean
  problems: string[]
  owners: OwnerSummary[]
  repos: RepoRow[]
  shared: RepoRow[]
  macOnly: MacOnlyRow[]
  others: { count: number; unsavedOrUnpushed: number }
  macs: MacSummary[]
  changes: ChangeEvent[]
  guard: GuardStatus
}

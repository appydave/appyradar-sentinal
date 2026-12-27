/**
 * Read-only questions to GitHub through the `gh` command. Every call is a plain
 * GET: no method flag, no field flag.
 */
import { why, type RunResult } from './ssh-run.js'
import type { GhRepo, GitHubGather, OwnerAnswer } from './types.js'

export type Gh = (args: string[]) => Promise<RunResult>

const AT_ONCE = 6
const FIELDS = '.[] | {id, full_name, visibility, private, fork, archived, size, pushed_at, admin: .permissions.admin}'

function parseRepos(ndjson: string): GhRepo[] {
  return ndjson.split('\n').filter(Boolean).map(l => {
    const r = JSON.parse(l)
    return {
      id:         r.id,
      fullName:   r.full_name,
      visibility: r.visibility ?? (r.private ? 'private' : 'public'),
      fork:       !!r.fork,
      archived:   !!r.archived,
      sizeKb:     r.size ?? 0,
      pushedAt:   r.pushed_at ?? null,
      admin:      !!r.admin,
    }
  })
}

async function pool<T, R>(items: T[], size: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++
      out[i] = await fn(items[i]!)
    }
  }))
  return out
}

export async function gatherGitHub(gh: Gh, progress: (s: string) => void = () => {}): Promise<GitHubGather> {
  const lines = (s: string) => s.split('\n').map(x => x.trim()).filter(Boolean)
  const list = async (path: string): Promise<{ repos?: GhRepo[]; error?: string }> => {
    const r = await gh(['api', '--paginate', path, '--jq', FIELDS])
    if (!r.ok) return { error: why(r) }
    try { return { repos: parseRepos(r.stdout) } } catch { return { error: 'unreadable answer' } }
  }

  progress('Asking GitHub who you are')
  const user = await gh(['api', 'user', '--jq', '.login'])
  const me = user.ok ? user.stdout.trim() : ''
  if (!me) return { owners: [], orgsListed: false, problems: [`GitHub could not be asked (${why(user)})`] }

  const problems: string[] = []
  const listed = await gh(['api', '--paginate', 'user/orgs?per_page=100', '--jq', '.[].login'])
  if (!listed.ok) problems.push(`The list of organisations could not be read (${why(listed)})`)

  const wanted: Array<{ login: string; kind: 'user' | 'org'; path: string }> = [
    { login: me, kind: 'user', path: 'user/repos?per_page=100&affiliation=owner' },
    ...(listed.ok ? lines(listed.stdout) : []).map(login => ({ login, kind: 'org' as const, path: `orgs/${login}/repos?per_page=100&type=all` })),
  ]
  let done = 0
  const owners = await pool(wanted, AT_ONCE, async (w): Promise<OwnerAnswer> => {
    const answer = await list(w.path)
    const orgs = wanted.length - 1
    progress(`Asking GitHub: ${++done} of ${wanted.length} (${orgs} ${orgs === 1 ? 'organisation' : 'organisations'} and you)`)
    return { login: w.login, kind: w.kind, ...answer }
  })

  const shared = await list('user/repos?per_page=100&affiliation=collaborator')
  if (shared.error) problems.push(`Repos shared with you could not be read (${shared.error})`)
  const mine = new Set(wanted.map(w => w.login.toLowerCase()))
  return {
    owners,
    orgsListed: listed.ok,
    shared: shared.repos?.filter(r => !mine.has(r.fullName.split('/')[0]!.toLowerCase())),
    problems,
  }
}

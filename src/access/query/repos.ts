/** The short text answer, for agents and people at a terminal. */
import type { RepoRow, RepoView } from '../../collect/repos/types.js'

export interface Ask { public?: boolean; org?: string; changes?: boolean }

const many = (n: number, one: string, more = one + 's') => `${n} ${n === 1 ? one : more}`
const work = (r: RepoRow) => r.clones.some(c => c.dirty || c.unpushed || c.unreadable)
const line = (r: RepoRow) =>
  [r.fullName, r.visibility, r.archived && 'archived', r.fork && 'fork', !r.admin && 'member, not owner',
    r.clones.length ? 'on ' + [...new Set(r.clones.map(c => c.machine))].join(' ') : 'not found on your Macs',
    work(r) && 'unsaved or unpushed'].filter(Boolean).join(' · ')

export function formatAnswer(view: RepoView, ask: Ask = {}, now: Date = new Date()): string {
  const org = ask.org?.toLowerCase()
  const repos = view.repos.filter(r => !org || r.owner.toLowerCase() === org)
  const orgs = view.owners.filter(o => o.kind === 'org').length
  const isPublic = repos.filter(r => r.visibility === 'public')
  const old = now.getTime() - Date.parse(view.countedAt) > 12 * 3_600_000

  const out = [
    `Counted ${view.countedAt}${old ? ' (more than 12 hours old)' : ''}${view.complete ? '' : ' (INCOMPLETE)'}`,
    ...view.problems.map(p => `  ! ${p}`),
    org
      ? `${ask.org}: ${many(repos.length, 'repo')}, ${isPublic.length} public`
      : `${many(orgs, 'organisation')}, ${many(repos.length, 'repo')}, ${isPublic.length} public`,
    view.guard.message,
  ]
  if (org && !view.owners.some(o => o.login.toLowerCase() === org)) out.push(`No owner called ${ask.org} in this count.`)

  if (ask.changes) {
    const changes = view.changes.filter(c => !org || c.repo.toLowerCase().startsWith(org + '/'))
    out.push('', changes.length ? 'Changes, newest first:' : 'No changes recorded.',
      ...changes.slice(0, 50).map(c => `${c.at.slice(0, 10)} ${c.kind} ${c.repo}${c.from ? ` (from ${c.from})` : ''}`))
  } else if (ask.public) {
    out.push('', ...isPublic.map(line))
  } else if (org) {
    out.push('', ...repos.map(line))
  } else {
    const now_ = view.changes.filter(c => c.at === view.countedAt && (c.kind === 'became-public' || c.kind === 'new-public'))
    out.push(now_.length ? `BECAME PUBLIC since the count before: ${now_.map(c => c.repo).join(', ')}` : 'Nothing became public since the count before.',
      `${many(view.macOnly.length, 'folder')} on a Mac only, ${many(repos.filter(work).length, 'repo')} with unsaved or unpushed work`)
  }
  return out.join('\n')
}

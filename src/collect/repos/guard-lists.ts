/**
 * The two lists the public push guard reads, in the format its own
 * refresh-lists writes: one `owner/repo` per line, sorted, no header.
 *
 * A full replacement only follows a complete, believable count. Taking a repo
 * GitHub calls public OFF the private list happens in every run, because that
 * only makes the guard stricter.
 */
import { join } from 'node:path'
import { readLines, writePrivateFile } from './store.js'
import type { GhRepo, GuardStatus } from './types.js'

export const PRIVATE_LIST = 'private-repos.txt'
export const PUBLIC_LIST = 'public-repos.txt'

const low = (s: string) => s.toLowerCase()
const names_ = (n: number) => `${n} ${n === 1 ? 'name' : 'names'}`

function sorted(names: string[]): string[] {
  const unique = new Map(names.map(n => [low(n), n]))
  return [...unique.keys()].sort().map(k => unique.get(k)!)
}

function disagreements(list: string[], wanted: string[]): number {
  const a = new Set(list.map(low))
  const b = new Set(wanted.map(low))
  return [...a].filter(x => !b.has(x)).length + [...b].filter(x => !a.has(x)).length
}

export function updateGuardLists(o: {
  dir: string; repos: GhRepo[]; complete: boolean; writing: boolean
  /** Earlier names of repos that are public now: GitHub still sends those names to them. */
  oldPublicNames?: string[]
}): GuardStatus & { wrote: boolean } {
  const files = { private: join(o.dir, PRIVATE_LIST), public: join(o.dir, PUBLIC_LIST) }
  const old = { private: readLines(files.private), public: readLines(files.public) }
  const names = (v: GhRepo['visibility']) => sorted(o.repos.filter(r => r.visibility === v).map(r => r.fullName))
  const now = { private: names('private'), public: names('public') }
  const write = (path: string, list: string[]) => writePrivateFile(path, list.map(n => n + '\n').join(''))
  const differ = () => ({ private: disagreements(old.private, now.private), public: disagreements(old.public, now.public) })

  if (!o.writing) {
    const d = differ()
    const message = d.private || d.public
      ? `The push guard's lists disagree with this count: ${names_(d.private)} on the private list, ${names_(d.public)} on the public list. They are not being written here.`
      : `The push guard's lists agree with this count. They are not being written here.`
    return { writing: false, wrote: false, message, differ: d }
  }

  const known = new Set(o.repos.map(r => low(r.fullName)))
  const vanished = (list: string[]) => list.filter(n => !known.has(low(n))).length
  const held =
    !o.complete ? 'the count is incomplete'
    : now.private.length === 0 ? 'it would leave the private list empty'
    : vanished(old.private) * 5 > old.private.length || vanished(old.public) * 5 > old.public.length
      ? 'more than a fifth of a list would vanish'
      : null

  if (!held) {
    write(files.private, now.private)
    write(files.public, now.public)
    return { writing: true, wrote: true, message: 'The push guard\'s lists were written from this count.', differ: { private: 0, public: 0 } }
  }

  const isPrivate = new Set(now.private.map(low))
  const isPublic = new Set([...now.public, ...(o.oldPublicNames ?? []).filter(n => !isPrivate.has(low(n)))].map(low))
  const kept = old.private.filter(n => !isPublic.has(low(n)))
  const removed = old.private.length - kept.length
  if (removed) write(files.private, kept)
  old.private = kept
  return {
    writing: true,
    wrote: removed > 0,
    message: `The push guard's lists were not replaced: ${held}.` + (removed ? ` ${removed === 1 ? '1 public repo was' : removed + ' public repos were'} taken off the private list.` : ''),
    differ: differ(),
  }
}

/** Takes one owner's names off both lists. Off the private list only makes the guard stricter. */
export function dropOwnerFromLists(dir: string, owner: string): number {
  let taken = 0
  for (const file of [PRIVATE_LIST, PUBLIC_LIST]) {
    const path = join(dir, file)
    const old = readLines(path)
    const kept = old.filter(n => !low(n).startsWith(low(owner) + '/'))
    if (kept.length === old.length) continue
    taken += old.length - kept.length
    writePrivateFile(path, kept.map(n => n + '\n').join(''))
  }
  return taken
}

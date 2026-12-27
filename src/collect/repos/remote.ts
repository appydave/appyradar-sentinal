/** Matching a clone's remote address to a GitHub repository name. */

const GITHUB_HOST = /^(?:(?:ssh\.|www\.)?github\.com(?:[-_][\w-]+)?|github[-_][\w-]+)$/i

/** `owner/repo` in lower case, or null when the address is not GitHub. */
export function repoKey(remote: string): string | null {
  const url = remote.match(/^(?:https?|ssh|git|git\+ssh):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/i)
  const scp = url ? null : remote.match(/^(?:[^/@:]+@)?([^/:]+):(?!\/\/)(.+)$/)
  const m = url ?? scp
  if (!m || !GITHUB_HOST.test(m[1]!)) return null
  const parts = m[2]!.replace(/^\/+|\/+$/g, '').replace(/\.git$/i, '').split('/')
  return parts.length === 2 ? parts.join('/').toLowerCase() : null
}

export function stripCredentials(remote: string): string {
  return remote.replace(/^([a-z+]+:\/\/)[^/]*@/i, '$1')
}

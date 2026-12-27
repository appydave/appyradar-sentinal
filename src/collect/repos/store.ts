/** Files with private names: whole file to a temporary name, then renamed, mode 0600. */
import { chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export function writePrivateFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true })
  const tmp = `${path}.tmp-${process.pid}`
  writeFileSync(tmp, content, { mode: 0o600 })
  chmodSync(tmp, 0o600)
  renameSync(tmp, path)
}

export function readLines(path: string): string[] {
  try {
    return readFileSync(path, 'utf8').split('\n').map(l => l.trim()).filter(Boolean)
  } catch (e: any) {
    if (e.code === 'ENOENT') return []
    throw e
  }
}

/** undefined when the file is not there; a damaged file is an error, not an empty one. */
export function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  } catch (e: any) {
    if (e.code === 'ENOENT') return undefined
    throw e
  }
}

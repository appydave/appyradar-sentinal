/**
 * One count at a time across programs (page, command, collection loop).
 * The lock holds the process id and that process's start time, so a dead
 * holder, or a reused id, is taken over.
 */
import { execFileSync } from 'node:child_process'
import { mkdirSync, rmdirSync, statSync, unlinkSync } from 'node:fs'
import { dirname } from 'node:path'
import { readJson, writePrivateFile } from './store.js'

interface Holder { pid: number; started: string }

function startedAt(pid: number): string {
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' },   // the date's wording follows the language setting
    }).trim()
  } catch {
    return ''
  }
}

export function lockHeld(path: string): boolean {
  let holder: Holder | undefined
  try { holder = readJson<Holder>(path) } catch { return false }
  if (!holder) return false
  const started = startedAt(holder.pid)
  return started !== '' && started === holder.started
}

/** A release function, or null when someone else is counting. */
export function takeLock(path: string): (() => void) | null {
  mkdirSync(dirname(path), { recursive: true })
  const mutex = `${path}.takeover`   // mkdir is atomic: only one caller checks and writes
  try {
    mkdirSync(mutex)
  } catch {
    try { if (Date.now() - statSync(mutex).mtimeMs > 60_000) rmdirSync(mutex) } catch {}
    return null
  }
  try {
    if (lockHeld(path)) return null
    const mine: Holder = { pid: process.pid, started: startedAt(process.pid) }
    writePrivateFile(path, JSON.stringify(mine))
    return () => { try { unlinkSync(path) } catch {} }
  } finally {
    rmdirSync(mutex)
  }
}

/**
 * An async command with a time limit. Unlike `sshScript` in ../ssh/client.ts it
 * never blocks the program, keeps stderr, and says when something went wrong.
 */
import { spawn } from 'node:child_process'

export interface RunResult { ok: boolean; stdout: string; stderr: string; error?: string }

const MAX_BYTES = 64 * 1024 * 1024

export function run(
  cmd: string,
  args: string[],
  o: { input?: string; timeoutMs: number; env?: NodeJS.ProcessEnv },
): Promise<RunResult> {
  return new Promise(resolve => {
    // detached: the time limit has to end the whole group, not only the shell
    const child = spawn(cmd, args, { env: o.env ?? process.env, detached: true })
    const out: Buffer[] = []
    const err: Buffer[] = []
    let size = 0
    let failed: string | undefined
    const stop = (why: string) => {
      failed = why
      try { process.kill(-child.pid!, 'SIGKILL') } catch { child.kill('SIGKILL') }
    }
    const timer = setTimeout(() => stop(`time limit of ${o.timeoutMs / 1000}s passed`), o.timeoutMs)
    const take = (into: Buffer[]) => (d: Buffer) => {
      size += d.length
      if (size > MAX_BYTES) stop('answer too large')
      else into.push(d)
    }
    child.stdout.on('data', take(out))
    child.stderr.on('data', take(err))
    child.stdin.on('error', () => {})
    const done = (code: number | null) => {
      clearTimeout(timer)
      const stderr = Buffer.concat(err).toString('utf8')
      const error = failed ?? (code === 0 ? undefined : `exit ${code}`)
      resolve({ ok: !error, stdout: Buffer.concat(out).toString('utf8'), stderr, error })
    }
    child.on('error', e => { failed = e.message; done(null) })
    child.on('close', done)
    child.stdin.end(o.input ?? '')
  })
}

/** One line for a person: what failed and the first thing the command said. */
export function why(r: RunResult): string {
  const said = r.stderr.split('\n').find(l => l.trim()) ?? ''
  return [r.error, said.trim()].filter(Boolean).join(': ').slice(0, 160)
}

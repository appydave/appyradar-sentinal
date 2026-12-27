/** The real count: settings from sentinel.config.json, `gh`, ssh and the files here. */
import { readFileSync, existsSync } from 'node:fs'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { join } from 'node:path'
import { CONFIG_PATH, SNAPSHOT_DIR, STATE_DIR } from '../../constants.js'
import { SSH_OPTS } from '../ssh/client.js'
import { runCount, viewPath, type CountDeps } from './count.js'
import { gatherGitHub } from './github.js'
import { PRIVATE_LIST, PUBLIC_LIST } from './guard-lists.js'
import type { Registry } from './join.js'
import { parseScan, scanScript } from './mac-scan.js'
import { run, why } from './ssh-run.js'
import { readJson } from './store.js'
import type { RepoMachine, RepoView } from './types.js'

export interface RepoConfig {
  repoMachines: RepoMachine[]
  repoPagePort: number
  repoCountIntervalHours: number
  repoGuardLists: boolean
  repoGuardDir: string
  repoSecretsReportUrl?: string
  appsJsonPath: string
  locationsJsonPath: string
}

const DEFAULTS: RepoConfig = {
  repoMachines: [],
  repoPagePort: 7260,
  repoCountIntervalHours: 12,
  repoGuardLists: false,
  repoGuardDir: '~/.config/appydave',
  appsJsonPath: '~/.config/appydave/apps.json',
  locationsJsonPath: '~/.config/appydave/locations.json',
}

export function loadRepoConfig(path: string = CONFIG_PATH): RepoConfig {
  return { ...DEFAULTS, ...readJson<Partial<RepoConfig>>(path) }
}

const expand = (p: string) => p.replace(/^~(?=\/|$)/, homedir())

export function isThisMachine(host: string): boolean {
  const bare = host.replace(/^.*@/, '').toLowerCase()
  if (bare === 'localhost' || bare.split('.')[0] === hostname().toLowerCase().split('.')[0]) return true
  return Object.values(networkInterfaces()).flat().some(i => i?.address === bare)
}

const sshArgs = (host: string, command: string) =>
  [...SSH_OPTS.split(' '), '-o', 'ServerAliveInterval=10', '--', host, command]

export function scanMac(machine: RepoMachine, owners: string[], guardDir: string, timeoutMs = 180_000) {
  const input = scanScript({ owners, guardDir })
  const answer = isThisMachine(machine.host)
    ? run('nice', ['-n', '15', 'bash', '-s'], { input, timeoutMs })
    : run('ssh', sshArgs(machine.host, 'nice -n 15 bash -s'), { input, timeoutMs })
  return answer.then(r => {
    if (!r.ok) throw new Error(why(r))
    return parseScan(r.stdout)
  })
}

/** Copy both lists to another Mac: to `.new` first, renamed only when it all arrived. */
export async function pushLists(machine: RepoMachine, guardDir: string): Promise<boolean> {
  if (isThisMachine(machine.host)) return true
  const local = expand(guardDir)
  const remote = local.startsWith(homedir() + '/') ? `"$HOME"/'${local.slice(homedir().length + 1)}'` : `'${local}'`
  for (const file of [PRIVATE_LIST, PUBLIC_LIST]) {
    if (!existsSync(join(local, file))) continue
    const content = readFileSync(join(local, file), 'utf8')
    const lines = content.split('\n').length - 1
    const command = `umask 077; d=${remote}; mkdir -p "$d" && cat > "$d/${file}.new" && ` +
      `[ "$(wc -l < "$d/${file}.new" | tr -d ' ')" = ${lines} ] && mv "$d/${file}.new" "$d/${file}"`
    const r = await run('ssh', sshArgs(machine.host, command), { input: content, timeoutMs: 30_000 })
    if (!r.ok) return false
  }
  return true
}

export function loadRegistry(config: RepoConfig): Registry {
  const read = (p: string): any => { try { return readJson(expand(p)) } catch { return undefined } }
  const apps = read(config.appsJsonPath)?.apps ?? {}
  const places: any[] = read(config.locationsJsonPath)?.locations ?? []
  return {
    apps: Object.entries(apps).flatMap(([name, a]: [string, any]) => (a?.path ? [{ name, path: a.path }] : [])),
    places: places.map(p => ({ name: p.key, path: p.path, remote: p.git_remote ?? undefined })),
  }
}

export function liveDeps(progress?: (s: string) => void, config: RepoConfig = loadRepoConfig()): CountDeps {
  const guardDir = expand(config.repoGuardDir)
  const gh = (args: string[]) => run('gh', args, { timeoutMs: 90_000, env: { ...process.env, GH_PROMPT_DISABLED: '1' } })
  return {
    stateDir: STATE_DIR,
    snapshotDir: SNAPSHOT_DIR,
    machines: config.repoMachines,
    gather: p => gatherGitHub(gh, p),
    scan: (m, owners) => scanMac(m, owners, config.repoGuardDir),
    guard: { dir: guardDir, writing: config.repoGuardLists === true, push: m => pushLists(m, config.repoGuardDir) },
    registry: loadRegistry(config),
    progress,
  }
}

export const readView = (): RepoView | null => readJson<RepoView>(viewPath(SNAPSHOT_DIR)) ?? null
export const countNow = (progress?: (s: string) => void) => runCount(liveDeps(progress))

/** For the collection loop: throttled the way drift is. */
export function isCountDue(countedAt: string | undefined, hours: number, now: Date = new Date()): boolean {
  const last = countedAt ? Date.parse(countedAt) : NaN
  return Number.isNaN(last) || now.getTime() - last >= hours * 3_600_000
}

export async function countIfDue(log: (s: string) => void): Promise<void> {
  if (!isCountDue(readView()?.countedAt, loadRepoConfig().repoCountIntervalHours)) return
  const r = await countNow(log)
  log(r.busy ? 'repo count already running' : `repo count done: ${r.view.repos.length} repos`)
}

/** Runs the page on 127.0.0.1. A count starts only when the page asks for one. */
import { countNow, loadRepoConfig, readView } from '../../collect/repos/live.js'
import { lockPath } from '../../collect/repos/count.js'
import { lockHeld } from '../../collect/repos/lock.js'
import { STATE_DIR } from '../../constants.js'
import { createPageServer } from './server.js'

export function startPage() {
  const config = loadRepoConfig()
  const port = config.repoPagePort
  let running = false
  let step = ''
  let error: string | undefined
  const elsewhere = () => !running && lockHeld(lockPath(STATE_DIR))

  const server = createPageServer({
    port: () => port,
    read: () => ({
      view: readView(),
      counting: running || elsewhere(),
      step: elsewhere() ? 'Another program is counting' : step,
      error,
      secretsReportUrl: config.repoSecretsReportUrl,
    }),
    count: () => {
      if (running || elsewhere()) return false
      running = true
      step = 'Starting'
      error = undefined
      countNow(s => { step = s })
        .catch(e => { error = String(e.message ?? e); console.error('count failed:', error) })
        .finally(() => { running = false; step = '' })
      return true
    },
  })
  server.listen(port, '127.0.0.1', () => console.log(`AppyRadar Repos: http://127.0.0.1:${port}`))
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { server.close(); process.exit(0) })
  return server
}

import { forgetOwner } from '../../collect/repos/count.js'
import { countNow, liveDeps, readView } from '../../collect/repos/live.js'
import { formatAnswer } from '../query/repos.js'

const USAGE = 'usage: radar-repos [--count] [--json] [--public] [--org <name>] [--changes] [--forget <organisation>]'

export async function main(argv: string[]): Promise<number> {
  if (argv[0] === '--forget') {
    const name = argv[1]
    if (argv.length !== 2 || !name || name.startsWith('--')) { console.error(USAGE); return 2 }
    const r = forgetOwner(liveDeps(), name)
    console.log(r.message)
    return r.ok ? 0 : r.busy ? 3 : 1
  }
  const known = new Set(['--count', '--json', '--public', '--changes', '--org'])
  const orgAt = argv.indexOf('--org')
  const org = orgAt >= 0 ? argv[orgAt + 1] : undefined
  const bad = argv.find((a, i) => !known.has(a) && !(orgAt >= 0 && i === orgAt + 1))
  if (bad || (orgAt >= 0 && (!org || org.startsWith('--')))) {
    console.error(USAGE)
    return 2
  }

  let view
  if (argv.includes('--count')) {
    const r = await countNow(s => console.error(s))
    if (r.busy) { console.error('A count is already running. Try again shortly.'); return 3 }
    view = r.view
  } else {
    view = readView()
  }
  if (!view) { console.error('No count yet. Run: radar-repos --count'); return 1 }

  const ask = { public: argv.includes('--public'), changes: argv.includes('--changes'), org }
  if (!argv.includes('--json')) console.log(formatAnswer(view, ask))
  else {
    const mine = (r: { owner: string; visibility: string }) =>
      (!org || r.owner.toLowerCase() === org.toLowerCase()) && (!ask.public || r.visibility === 'public')
    console.log(JSON.stringify(ask.changes
      ? { countedAt: view.countedAt, complete: view.complete, problems: view.problems, changes: view.changes }
      : { ...view, repos: view.repos.filter(mine) }, null, 2))
  }
  return 0
}

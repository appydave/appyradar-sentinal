// Everything from GitHub and from the Macs goes onto the page as text. Never as HTML.
'use strict'
const $ = id => document.getElementById(id)

function el(tag, props, ...children) {
  const node = document.createElement(tag)
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'text') node.textContent = v
    else if (k === 'on') for (const [event, fn] of Object.entries(v)) node.addEventListener(event, fn)
    else if (k === 'class') node.className = v
    else node.setAttribute(k, v)
  }
  node.append(...present(children))
  return node
}
/** The browser prints a bare null as the word "null". */
function present(list) { return list.filter(c => c !== null && c !== undefined && c !== false) }
function put(id, ...children) { $(id).replaceChildren(...present(children)) }

/** A folder that may break after a "/", never in the middle of a word. */
function path(text, cls) {
  const parts = String(text).split(/(?<=\/)/)
  const piece = p => el('span', { class: 'seg', text: p })
  return el('span', { class: 'path' + (cls ? ' ' + cls : '') }, ...parts.flatMap((p, i) => i ? [el('wbr'), piece(p)] : [piece(p)]))
}

const STALE_MS = 12 * 3600000
const FILTERS = [
  ['public', 'Public'],
  ['github', 'Not found on your Macs'],
  ['mac', 'On a Mac only'],
  ['work', 'Unsaved or unpushed'],
  ['archived', 'Archived'],
  ['fork', 'Forks'],
]
const KEY = 'appyradar-repos'

let data = null
let shownCount = null
let autoStarted = false
const open = new Set()
let chosen = { search: '', filters: [] }
try { chosen = Object.assign(chosen, JSON.parse(localStorage.getItem(KEY) || '{}')) } catch {}
const remember = () => { try { localStorage.setItem(KEY, JSON.stringify(chosen)) } catch {} }

const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many || one + 's')
const pad = n => String(n).padStart(2, '0')
function when(iso) {
  if (!iso) return 'never'
  const d = new Date(iso)
  const time = pad(d.getHours()) + ':' + pad(d.getMinutes())
  if (d.toDateString() === new Date().toDateString()) return 'today ' + time
  return d.toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) + ' ' + time
}
function age(iso) {
  const minutes = Math.max(1, Math.round((Date.now() - Date.parse(iso)) / 60000))
  return minutes < 60 ? plural(minutes, 'minute') : minutes < 2880 ? plural(Math.round(minutes / 60), 'hour') : plural(Math.round(minutes / 1440), 'day')
}
const date = iso => iso ? new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' }) : 'never pushed'
const size = kb => kb >= 1048576 ? (kb / 1048576).toFixed(1) + ' GB' : kb >= 1024 ? Math.round(kb / 1024) + ' MB' : kb + ' KB'
const hasWork = c => c.dirty > 0 || c.unpushed > 0

// ── what matches ──────────────────────────────────────────────────────────────
const TESTS = {
  public:   i => !i.local && i.r.visibility === 'public',
  github:   i => !i.local && i.r.clones.length === 0,
  mac:      i => i.local,
  work:     i => i.clones.some(c => hasWork(c) || c.unreadable),
  archived: i => !i.local && i.r.archived,
  fork:     i => !i.local && i.r.fork,
}
function items(view) {
  const repo = r => ({
    local: false, r, clones: r.clones,
    words: [r.fullName, r.app, r.place, ...r.clones.map(c => c.folder + ' ' + c.machine)].join(' ').toLowerCase(),
  })
  const local = c => ({ local: true, c, clones: [c], words: (c.folder + ' ' + c.machine + ' ' + (c.remote || '')).toLowerCase() })
  return { repos: view.repos.map(repo), local: view.macOnly.map(local) }
}
function matcher(filters) {
  const words = chosen.search.toLowerCase().split(/\s+/).filter(Boolean)
  return i => words.every(w => i.words.includes(w)) && filters.every(f => TESTS[f](i))
}

// ── pieces ────────────────────────────────────────────────────────────────────
function workText(c) {
  if (c.unreadable) return el('span', { class: 'bad', text: ' could not read' })
  const bits = []
  if (c.dirty) bits.push(plural(c.dirty, 'unsaved file'))
  if (c.unpushed) bits.push(plural(c.unpushed, 'unpushed commit'))
  if (!bits.length) return el('span', { class: 'meta', text: ' clean' })
  return el('span', { class: 'work' }, ...bits.flatMap((b, i) => [i ? ', ' : ' ', el('span', { class: 'whole', text: b })]))
}
function cloneLine(c) {
  return el('div', null,
    el('b', { text: c.machine }), ' ', path(c.folder, 'meta'), c.branch ? el('span', { class: 'meta', text: ' (' + c.branch + ')' }) : null,
    workText(c),
    c.worktrees ? el('span', { class: 'meta' }, ' · ', el('span', { class: 'whole', text: plural(c.worktrees, 'worktree') })) : null,
    c.asOf ? el('span', { class: 'meta', text: ' · as of ' + when(c.asOf) }) : null)
}
const tag = (text, extra) => el('span', { class: 'tag' + (extra ? ' ' + extra : ''), text })
function repoRow(r, showOwner) {
  const url = 'https://github.com/' + r.fullName.split('/').map(encodeURIComponent).join('/')
  return el('div', { class: 'row' },
    el('div', null,
      el('a', { href: url, target: '_blank', rel: 'noreferrer', text: showOwner ? r.fullName : r.name }),
      r.visibility === 'public' ? tag('PUBLIC', 'public') : null,
      r.visibility === 'internal' ? tag('internal', 'internal') : null,
      r.fork ? tag('fork') : null,
      r.archived ? tag('archived') : null,
      r.admin ? null : tag('Member, not owner'),
      r.renamedFrom ? el('div', { class: 'meta', text: 'renamed from ' + r.renamedFrom }) : null,
      r.asOf ? el('div', { class: 'meta', text: 'from an earlier count, ' + when(r.asOf) }) : null),
    el('div', null, ...(r.clones.length ? r.clones.map(cloneLine) : [el('span', { class: 'meta', text: 'not found on your Macs' })])),
    el('div', { class: 'meta' },
      el('div', { text: date(r.pushedAt) + ' · ' + size(r.sizeKb) }),
      r.app ? el('div', { text: 'app: ' + r.app }) : null,
      r.place ? el('div', { text: 'place: ' + r.place }) : null))
}
function localRow(c) {
  return el('div', { class: 'row' },
    el('div', null, path(c.folder)),
    el('div', null, cloneLine(c)),
    el('div', { class: 'meta' }, c.why, c.remote ? path(' (' + c.remote + ')') : null))
}
/** A foldable block whose contents are built the first time it is opened. */
function fold(key, summary, build, cls, forceOpen) {
  const node = el('details', { class: 'card ' + (cls || '') }, el('summary', null, ...summary))
  let built = false
  const fill = () => { if (!built && node.open) { built = true; node.append(...present(build())) } }
  node.open = forceOpen || open.has(key)
  fill()
  node.addEventListener('toggle', () => { node.open ? open.add(key) : open.delete(key); fill() })
  return node
}

// ── sections ──────────────────────────────────────────────────────────────────
function renderPublic(view) {
  const isPublic = e => e.kind === 'became-public' || e.kind === 'new-public'
  const line = e => el('li', null, el('b', { text: e.repo }),
    el('span', { class: 'meta', text: (e.kind === 'new-public' ? ' · new, and public' : ' · was private') + ' · seen ' + when(e.at) }))
  const latest = view.changes.filter(e => isPublic(e) && e.at === view.countedAt)
  const earlier = view.changes.filter(e => isPublic(e) && e.at !== view.countedAt && Date.parse(view.countedAt) - Date.parse(e.at) < 7 * 86400000)
  const nodes = [latest.length
    ? el('div', { class: 'loud' }, el('strong', { text: '⚠ ' + plural(latest.length, 'repo') + ' became public' }), el('ul', null, ...latest.map(line)))
    : el('p', { class: 'note', text: 'Nothing became public since the last count.' })]
  if (earlier.length) nodes.push(el('div', { class: 'note' }, 'Earlier in the last 7 days:', el('ul', null, ...earlier.map(line))))
  put('public', ...nodes)
}

function renderLooks(view) {
  const all = [...view.repos, ...view.shared]
  const working = all.flatMap(r => r.clones.filter(c => hasWork(c) || c.unreadable).map(c => ({ name: r.fullName, c })))
    .concat(view.macOnly.filter(c => hasWork(c) || c.unreadable).map(c => ({ name: c.folder, c })))
  put('looks', 
    fold('look-mac', [el('b', { text: String(view.macOnly.length) }), ' on a Mac only'],
      () => view.macOnly.length ? view.macOnly.map(localRow) : [el('p', { class: 'note', text: 'None.' })]),
    fold('look-work', [el('b', { text: String(working.length) }), (working.length === 1 ? ' folder' : ' folders') + ' with unsaved or unpushed work, or unreadable'],
      () => [
        ...working.map(w => el('div', { class: 'row' }, el('div', null, path(w.name)), el('div', null, cloneLine(w.c))))]))
}

function renderFilters() {
  const all = items(data.view)
  const boxes = FILTERS.map(([id, label]) => {
    const on = chosen.filters.includes(id)
    const would = matcher(on ? chosen.filters : [...chosen.filters, id])
    const n = [...all.repos, ...all.local].filter(would).length
    const box = el('input', { type: 'checkbox', id: 'f-' + id, on: { change: () => {
      chosen.filters = box.checked ? [...chosen.filters, id] : chosen.filters.filter(f => f !== id)
      remember(); renderList(); renderFilters(); const again = $('f-' + id); if (again && again.focus) again.focus()
    } } })
    box.checked = on
    return el('label', { class: 'chip' + (on ? ' on' : '') }, box, label + ' ' + n)
  })
  put('filters', ...boxes)
}

function renderList() {
  const view = data.view
  const all = items(view)
  const match = matcher(chosen.filters)
  const narrowed = chosen.search.trim() !== '' || chosen.filters.length > 0
  const repos = all.repos.filter(match)
  const local = all.local.filter(match)
  const groups = []
  if (narrowed && local.length) {
    groups.push(fold('g-local', [el('b', { text: 'On a Mac only' }), el('span', { text: plural(local.length, 'folder') })],
      () => local.map(i => localRow(i.c)), 'group', true))
  }
  for (const o of view.owners) {
    const mine = repos.filter(i => i.r.owner.toLowerCase() === o.login.toLowerCase()).map(i => i.r)
    if (narrowed && !mine.length) continue
    const last = mine.map(r => r.pushedAt).filter(Boolean).sort().pop()
    groups.push(fold('g-' + o.login, [
      el('b', { text: o.login + (o.kind === 'user' ? ' (you)' : '') }),
      el('span', { text: plural(mine.length, 'repo') }),
      el('span', { text: mine.filter(r => r.visibility === 'public').length + ' public' }),
      el('span', { text: last ? 'last change ' + date(last) : 'no changes' }),
      o.note || o.asOf ? el('span', { class: 'bad', text: (o.note || 'old') + (o.asOf ? ', rows from ' + when(o.asOf) : '') }) : null,
    ], () => mine.map(r => repoRow(r)), 'group', narrowed && repos.length <= 40))
  }
  put('groups', ...(groups.length ? groups : [el('p', { class: 'note', text: 'Nothing matches.' })]))
  $('matches').textContent = narrowed ? plural(repos.length, 'repo') + ' and ' + plural(local.length, 'Mac-only folder') + ' match' : ''
}

function renderRest(view) {
  put('shared', el('h2', { text: 'Shared with you' }),
    fold('shared', [el('b', { text: String(view.shared.length) }), (view.shared.length === 1 ? ' repo that belongs' : ' repos that belong') + ' to someone else, not in the totals'],
      () => view.shared.map(r => repoRow(r, true))))
  const changes = view.changes.map(e => el('li', { text: when(e.at) + ' · ' + e.kind.replace('-', ' ') + ' · ' + e.repo + (e.from ? ' (renamed from ' + e.from + ')' : '') }))
  const macs = view.macs.map(m => el('li', null, el('b', { text: m.name }), ': ' +
    (m.problem ? 'could not be searched this time (' + m.problem + '). Last searched ' + when(m.at) + '.'
      : 'searched in ' + plural(Math.round(m.tookSeconds), 'second') + ', ' + plural(m.clones, 'clone') + ' found.') +
    (m.listsAt ? " The push guard's lists there are " + age(m.listsAt) + ' old.' : " The push guard's lists are not there.") +
    (m.unreadableFolders.length ? ' Could not look in ' + m.unreadableFolders.join(', ') + '.' : '')))
  const searched = [...new Set(view.macs.flatMap(m => m.searched || []))]
  const skipped = [...new Set(view.macs.flatMap(m => m.notSearched || []))]
  const report = data.secretsReportUrl && /^https?:\/\//.test(data.secretsReportUrl)
    ? el('p', null, el('a', { href: data.secretsReportUrl, target: '_blank', rel: 'noreferrer', text: 'Secrets check results' })) : null
  put('foot', 
    el('p', { class: 'note', text: "Other people's code on your Macs: " + plural(view.others.count, 'clone') + ', ' + view.others.unsavedOrUnpushed + ' with unsaved or unpushed work. Not listed.' }),
    fold('changes', ['All recorded changes (' + view.changes.length + ')'], () => [el('ul', null, ...changes)]),
    el('h2', { text: 'What was searched' }),
    searched.length ? el('p', { text: 'Searched: ' + searched.join(' and ') + '.' + (skipped.length ? ' Not searched: ' + skipped.join(', ') + '.' : '') + " Under ~/dev/upstream only your own owners' repos are listed." }) : null,
    el('ul', null, ...(macs.length ? macs : [el('li', { text: 'No Macs are set up to be searched.' })])),
    el('p', { class: 'note', text: 'The push guard is the check that stops private text going to a public repo. ' + view.guard.message }),
    el('p', { class: 'note', text: 'Unpushed means since that Mac last fetched.' }),
    report)
}

function renderStatus() {
  const view = data.view
  const button = $('again')
  button.disabled = !!data.counting
  button.textContent = data.counting ? 'Counting…' : 'Count again'
  $('progress').textContent = data.counting ? (data.step || 'Counting') : (data.error ? 'The count failed: ' + data.error : '')
  if (!view) { $('headline').textContent = 'No count yet.'; return }
  const orgs = view.owners.filter(o => o.kind === 'org').length
  $('headline').textContent = [
    plural(orgs, 'organisation'), plural(view.repos.length, 'repo'),
    view.repos.filter(r => r.visibility === 'public').length + ' public',
    'counted ' + when(view.countedAt),
  ].join(', ')
  const old = Date.now() - Date.parse(view.countedAt) > STALE_MS
  const problems = [...(view.complete ? [] : ['This count is incomplete.']), ...view.problems, ...(old ? ['This count is more than 12 hours old.'] : [])]
  const guard = view.guard.differ.private || view.guard.differ.public ? [view.guard.message] : []
  problems.push(...guard)
  put('problems', ...problems.map(p => el('li', { text: p })))
}

async function refresh() {
  try {
    const res = await fetch('/api/repos')
    data = await res.json()
  } catch {
    $('progress').textContent = 'AppyRadar is not answering.'
    return
  }
  renderStatus()
  const view = data.view
  if (view && view.countedAt !== shownCount) {
    shownCount = view.countedAt
    renderPublic(view); renderLooks(view); renderFilters(); renderList(); renderRest(view)
  }
  const stale = !view || Date.now() - Date.parse(view.countedAt) > STALE_MS
  if (stale && !data.counting && !autoStarted) { autoStarted = true; await start() }
  else if (data.counting) setTimeout(refresh, 1500)
}

async function start() {
  const button = $('again')
  button.disabled = true
  button.textContent = 'Counting…'
  try { await fetch('/api/repos/count', { method: 'POST' }) } catch {}
  setTimeout(refresh, 500)
}

$('again').addEventListener('click', start)
$('search').value = chosen.search
$('search').addEventListener('input', () => {
  chosen.search = $('search').value
  remember()
  if (data && data.view) { renderList(); renderFilters() }
})
document.addEventListener('keydown', e => {
  const box = $('search')
  if (e.key === '/' && e.target !== box) { e.preventDefault(); box.focus() }
  if (e.key === 'Escape' && e.target === box) { box.value = ''; chosen.search = ''; remember(); if (data && data.view) { renderList(); renderFilters() } }
})
refresh()

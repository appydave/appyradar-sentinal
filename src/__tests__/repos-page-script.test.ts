import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const SCRIPT = readFileSync(new URL('../access/page/page.js', import.meta.url), 'utf8')
const EVIL = '~/dev/<img src=x onerror=alert(1)>'

/** Just enough of a browser page to run the script and see how text went in. */
function fakePage(data: unknown) {
  const asHtml: string[] = []
  const texts: string[] = []
  const posts: string[] = []
  const empties: unknown[] = []
  const tags: string[] = []
  // every fold counts as open, so what is inside it gets built
  const element = (tag = 'div'): any => Object.defineProperty(shape(tag), 'open', { get: () => true, set() {} })
  const shape = (tag: string): any => ({
    tag, children: [] as any[], attributes: {} as Record<string, string>, value: '', checked: false,
    hidden: false, disabled: false, className: '', dataset: {} as Record<string, string>,
    set textContent(v: string) { texts.push(String(v)); this.children = [] },
    set innerHTML(v: string) { asHtml.push(v) },
    set outerHTML(v: string) { asHtml.push(v) },
    insertAdjacentHTML(_w: string, v: string) { asHtml.push(v) },
    append(...c: any[]) { for (const x of c) { if (x === null || x === undefined || x === false) empties.push(x); if (typeof x === 'string') texts.push(x); this.children.push(x) } },
    replaceChildren(...c: any[]) { this.children = []; this.append(...c) },
    setAttribute(k: string, v: string) { this.attributes[k] = v },
    addEventListener() {}, focus() {}, querySelectorAll: () => [],
  })
  const byId: Record<string, any> = {}
  const document = { getElementById: (id: string) => (byId[id] ??= element()), createElement: (t: string) => { tags.push(t); return element(t) }, createTextNode: (t: string) => { texts.push(t); return t }, addEventListener() {} }
  const fetch = async (url: string, o?: { method?: string }) => {
    if (o?.method === 'POST') posts.push(url)
    return { ok: true, status: 200, json: async () => data }
  }
  const localStorage = { getItem: () => null, setItem() {} }
  const run = async () => {
    new Function('document', 'fetch', 'localStorage', 'setTimeout', SCRIPT)(document, fetch, localStorage, () => 0)
    await new Promise(r => setTimeout(r, 20))
  }
  return { run, asHtml, texts, posts, empties, tags }
}

const view = (countedAt: string) => ({
  view: {
    countedAt, complete: true, problems: [], owners: [{ login: 'acme-made-up', kind: 'org' }],
    repos: [], shared: [], changes: [], others: { count: 0, unsavedOrUnpushed: 0 }, macs: [],
    macOnly: [{ machine: 'mac-a', folder: EVIL, remote: null, branch: 'main', dirty: 0, unpushed: 0, worktrees: 0, unreadable: false, why: 'not on GitHub, only on this Mac' }],
    guard: { writing: false, message: '', differ: { private: 0, public: 0 } },
  },
  counting: false,
})

describe('the page script', () => {
  it('puts a folder named like HTML in as text', async () => {
    const p = fakePage(view(new Date().toISOString()))
    await p.run()
    expect(p.asHtml).toEqual([])
    expect(p.texts.join('')).toContain(EVIL)
  })
  it('never hands the browser an empty child, which it would print as "null"', async () => {
    const p = fakePage(view(new Date().toISOString()))
    await p.run()
    expect(p.empties).toEqual([])
  })
  it('lets a folder break after a slash, and keeps "1 unsaved file" in one piece', async () => {
    const data = view(new Date().toISOString())
    Object.assign(data.view.macOnly[0]!, { dirty: 1, worktrees: 2 })
    const p = fakePage(data)
    await p.run()
    expect(p.tags).toContain('wbr')
    expect(p.texts).toContain('1 unsaved file')
    expect(p.texts).toContain('2 worktrees')
    expect(p.texts).toContain(' folder with unsaved or unpushed work, or unreadable')
  })
  it('starts a count itself when the last one is over 12 hours old', async () => {
    const p = fakePage(view(new Date(Date.now() - 13 * 3_600_000).toISOString()))
    await p.run()
    expect(p.posts).toEqual(['/api/repos/count'])
  })
  it('does not when the count is fresh', async () => {
    const p = fakePage(view(new Date().toISOString()))
    await p.run()
    expect(p.posts).toEqual([])
  })
})

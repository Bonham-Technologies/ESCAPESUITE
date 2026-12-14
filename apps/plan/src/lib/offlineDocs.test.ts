import { describe, it, expect } from 'vitest'
import { OFFLINE_DOCS_TITLE, renderOfflineDocs } from './offlineDocs'
import type { UserDocsSource } from './userDocs'

/**
 * ESCSUITE-588: every user doc in one HTML file for the release, opened from
 * disk with no network. The CLI (`apps/plan/offline-docs.ts`) builds the
 * Content-Security-Policy with `scripts/offline-csp.mjs` and passes it in;
 * here a fixed policy stands in for it.
 */

const CSP = "default-src 'none'; style-src 'unsafe-inline'; script-src 'none'"

function memorySource(files: Record<string, string>, extra: string[] = []): UserDocsSource {
  return {
    files: () => Object.keys(files),
    read: (file) => files[file],
    exists: (path) => path in files || extra.includes(path),
    absolute: (file) => `/repo/${file}`,
  }
}

const DOCS = {
  'docs/user/README.md': '# Docs\n\nThis is [the index](README.md).\n\n- [Recording](recording.md)\n- [Air-gapped](offline.md)\n- [Verify](../VERIFY.md)',
  'docs/user/faq.md': '# FAQ\n\nSee [the offline origin](offline.md#the-shared-file-origin).',
  'docs/user/offline.md': '# Air-gapped\n\n## The shared file origin\n\nBack to [top](#) or [FAQ](faq.md).',
  'docs/user/recording.md': '# Recording & more\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n[Limits](/limitations)',
}
const render = (files: Record<string, string> = DOCS) =>
  renderOfflineDocs(memorySource(files, ['docs/VERIFY.md']), { csp: CSP })

/** The ids of every section heading, in document order. */
const pageIds = (out: string) => [...out.matchAll(/<h1 id="([^"]+)"/g)].map((m) => m[1])

describe('renderOfflineDocs', () => {
  it('writes one HTML document whose only policy is the one it was given, before anything else', () => {
    const out = render()
    expect(out.startsWith('<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8" />\n')).toBe(true)
    const metas = [...out.matchAll(/<meta http-equiv="Content-Security-Policy" content="([^"]*)" \/>/g)]
    expect(metas.map((m) => m[1])).toEqual([CSP])
    expect(out.indexOf('Content-Security-Policy')).toBeLessThan(out.indexOf('<style>'))
    expect(out).toContain(`<title>${OFFLINE_DOCS_TITLE}</title>`)
    expect(out.endsWith('</html>\n')).toBe(true)
  })

  it('escapes the policy it writes into the attribute', () => {
    const out = renderOfflineDocs(memorySource({ 'docs/user/README.md': '# D' }), { csp: `a "b" & c` })
    expect(out).toContain('content="a &quot;b&quot; &amp; c"')
  })

  it('puts the index first, then the pages in the order the index links them, then the rest by name', () => {
    expect(pageIds(render())).toEqual(['page-index', 'page-recording', 'page-offline', 'page-faq'])
  })

  it('orders pages the index does not link by code point, not by locale', () => {
    const out = render({ 'docs/user/b.md': '# B', 'docs/user/README.md': '# D', 'docs/user/a-z.md': '# AZ', 'docs/user/a.md': '# A' })
    // '-' (U+002D) sorts before '.' (U+002E), so a-z.md comes before a.md; a locale sort would put a.md first.
    expect(pageIds(out)).toEqual(['page-index', 'page-a-z', 'page-a', 'page-b'])
  })

  it('lists every page in a contents list that links to its section', () => {
    const out = render()
    const nav = out.slice(out.indexOf('<nav'), out.indexOf('</nav>'))
    expect([...nav.matchAll(/<a href="#([^"]+)">([^<]*)<\/a>/g)].map((m) => [m[1], m[2]])).toEqual([
      ['page-index', 'Docs'],
      ['page-recording', 'Recording &amp; more'],
      ['page-offline', 'Air-gapped'],
      ['page-faq', 'FAQ'],
    ])
  })

  it('gives each page one section with its title as the h1', () => {
    const out = render()
    expect(out).toContain('<section aria-labelledby="page-recording">\n<h1 id="page-recording">Recording &amp; more</h1>\n')
    expect(out.match(/<section /g)).toHaveLength(4)
  })

  it('makes every link between pages an anchor inside the file, and every anchor lands on an id', () => {
    const out = render()
    expect(out).toContain('<a href="#offline--the-shared-file-origin">the offline origin</a>')
    expect(out).toContain('<a href="#page-faq">FAQ</a>')
    expect(out).toContain('<a href="#page-offline">top</a>')
    expect(out).toContain('<a href="https://escapesuite.tech/limitations">Limits</a>')
    const ids = new Set([...out.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]))
    for (const [, target] of out.matchAll(/href="#([^"]*)"/g)) expect(ids, target).toContain(target)
  })

  it('carries no script, no stylesheet, image, frame or font file, and nothing it loads from the network', () => {
    const out = render()
    expect(out).not.toMatch(/<(script|link|img|iframe|object|embed|source|video|audio)\b/i)
    expect(out).not.toMatch(/\b(src|srcset)=/i)
    const style = out.slice(out.indexOf('<style>'), out.indexOf('</style>'))
    expect(style).not.toMatch(/url\(|@import/i)
  })

  it('renders the same bytes every time', () => {
    expect(render()).toBe(render())
  })

  it('fails, naming the anchor, on a link to an id that does not exist', () => {
    const files = { 'docs/user/README.md': '# D\n\n[x](faq.md#nowhere)', 'docs/user/faq.md': '# F' }
    expect(() => render(files)).toThrow('offline docs: a link to #faq--nowhere, which no element has')
  })

  it('fails, naming the id, when two elements would share one', () => {
    // A page named `-foo.md` takes the section id `page--foo`, which `page.md`'s heading "Foo" also takes.
    const files = { 'docs/user/README.md': '# D', 'docs/user/page.md': '# P\n\n## Foo', 'docs/user/-foo.md': '# F' }
    expect(() => render(files)).toThrow('offline docs: more than one element has the id page--foo')
  })

  it('fails without an index page, which the contents start from', () => {
    expect(() => render({ 'docs/user/faq.md': '# F' })).toThrow('offline docs: docs/user/README.md is missing')
  })
})

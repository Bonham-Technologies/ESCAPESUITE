/**
 * Every user doc (`docs/user/*.md`) in one HTML file, for the umbrella release
 * (ESCSUITE-588): `ESCAPESUITE-docs-<version>.html`, beside the offline
 * ESCAPECRAFT and ESCAPEARTIST files, for a reader with no network.
 *
 * The same pages the hub publishes at `/docs`, rendered in single-file mode
 * (`markdown.ts`): each page is a `<section>` headed by its title, a link
 * between pages is an anchor in the file, and a link to any other repo file or
 * to the hosted site is an ordinary https link the reader may click. The file
 * loads nothing: no script, no stylesheet, image, frame or font file, and its
 * one inline `<style>` has no `url()`. The Content-Security-Policy that makes
 * the browser hold it to that comes from the caller (`offline-docs.ts` builds
 * it with `scripts/offline-csp.mjs`), so this file has no Node imports.
 *
 * Its bytes depend only on the docs: no date, no version, no absolute path,
 * and every order is by code point, so a rebuild is byte-identical
 * (`scripts/compare-builds.mjs`).
 */
import { offlinePageId } from './markdown.ts'
import { loadUserDocs, type UserDoc, type UserDocsSource } from './userDocs.ts'

export const OFFLINE_DOCS_TITLE = 'ESCAPE Suite documentation'

const INDEX_FILE = 'docs/user/README.md'

/** Small, readable, light or dark with the system; tables scroll sideways in their box. */
const STYLE = `
  :root { color-scheme: light dark; --fg: #1a1a1a; --bg: #ffffff; --muted: #555555; --line: #d0d0d0; --code: #f2f2f2; --link: #0b57d0; }
  @media (prefers-color-scheme: dark) {
    :root { --fg: #e8e8e8; --bg: #121212; --muted: #b0b0b0; --line: #3a3a3a; --code: #1e1e1e; --link: #8ab4f8; }
  }
  body { margin: 0; color: var(--fg); background: var(--bg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  header, main { max-width: 48rem; margin: 0 auto; padding: 0 1.25rem; }
  header { border-bottom: 1px solid var(--line); padding-bottom: 1rem; }
  header p { color: var(--muted); }
  section { border-bottom: 1px solid var(--line); padding: 1rem 0 2rem; }
  a { color: var(--link); }
  code, pre { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 0.9em; background: var(--code); }
  code { padding: 0.1em 0.3em; border-radius: 3px; }
  pre { padding: 0.75rem; overflow-x: auto; }
  pre code { padding: 0; }
  .doc-table { overflow-x: auto; }
  table { border-collapse: collapse; }
  th, td { border: 1px solid var(--line); padding: 0.3rem 0.6rem; text-align: left; vertical-align: top; }
  blockquote { margin: 0; padding-left: 1rem; border-left: 3px solid var(--line); color: var(--muted); }
`

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/** Code-point order, the same on every machine and in every locale (file names are never equal). */
const byCodePoint = (a: string, b: string) => (a < b ? -1 : 1)

/** The index first, then the pages in the order the index links them, then the rest by file name. */
function inReadingOrder(docs: UserDoc[]): UserDoc[] {
  const index = docs.find((doc) => doc.file === INDEX_FILE)
  if (index === undefined) throw new Error(`offline docs: ${INDEX_FILE} is missing`)
  const byFile = new Map(docs.map((doc) => [doc.file, doc]))
  const ordered = [index]
  for (const link of index.repoLinks) {
    const doc = byFile.get(link)
    if (doc !== undefined && !ordered.includes(doc)) ordered.push(doc)
  }
  const rest = docs.filter((doc) => !ordered.includes(doc)).sort((a, b) => byCodePoint(a.file, b.file))
  return [...ordered, ...rest]
}

/** Throws unless every id is used once and every `#` link lands on one. */
function checkAnchors(html: string): void {
  const ids = new Set<string>()
  for (const [, id] of html.matchAll(/\sid="([^"]+)"/g)) {
    if (ids.has(id)) throw new Error(`offline docs: more than one element has the id ${id}`)
    ids.add(id)
  }
  for (const [, target] of html.matchAll(/href="#([^"]*)"/g)) {
    if (!ids.has(decodeURIComponent(target))) throw new Error(`offline docs: a link to #${target}, which no element has`)
  }
}

/** The whole offline docs file, with `csp` as its one Content-Security-Policy. */
export function renderOfflineDocs(source: UserDocsSource, { csp }: { csp: string }): string {
  const docs = inReadingOrder(loadUserDocs(source, { singleFile: true }))
  const contents = docs
    .map((doc) => `<li><a href="#${offlinePageId(doc.file)}">${escapeHtml(doc.title)}</a></li>`)
    .join('\n')
  const sections = docs
    .map((doc) => {
      const id = offlinePageId(doc.file)
      return `<section aria-labelledby="${id}">\n<h1 id="${id}">${escapeHtml(doc.title)}</h1>\n${doc.html}</section>`
    })
    .join('\n')
  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8" />',
    `<meta http-equiv="Content-Security-Policy" content="${escapeHtml(csp)}" />`,
    '<meta name="viewport" content="width=device-width, initial-scale=1" />',
    `<title>${OFFLINE_DOCS_TITLE}</title>`,
    `<style>${STYLE}</style>`,
    '</head>',
    '<body>',
    '<header>',
    `<p>${OFFLINE_DOCS_TITLE}: every guide in one file, for reading with no network. The same pages are online at <a href="https://escapesuite.tech/docs">escapesuite.tech/docs</a>.</p>`,
    '<nav aria-label="Pages">',
    '<ul>',
    contents,
    '</ul>',
    '</nav>',
    '</header>',
    '<main>',
    sections,
    '</main>',
    '</body>',
    '</html>',
    '',
  ].join('\n')
  checkAnchors(html)
  return html
}

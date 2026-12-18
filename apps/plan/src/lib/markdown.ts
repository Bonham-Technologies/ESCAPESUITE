/**
 * Renders the user docs (`docs/user/*.md`) to HTML for the hub's `/docs`
 * pages (ESCSUITE-558).
 *
 * Imported only by the Vite plugin (`userDocs.ts`), which renders every page
 * at build time, and by tests: the browser gets finished HTML from the
 * `virtual:user-docs` module, so `marked` never ships in the hub's bundle.
 *
 * The same files are what GitHub shows, so the HTML keeps GitHub's heading
 * anchors and the files' relative links are made to work on the hub: a link to
 * another user doc goes to its `/docs` page, a link to any other file in the
 * repo goes to that file on GitHub. The files are the repo's own, but they are
 * treated as text all the same: raw HTML is shown escaped, and a link whose URL
 * is not http(s), mailto, an anchor or a path on this host renders as its text
 * alone.
 *
 * The release also carries every user doc in one offline HTML file
 * (`offlineDocs.ts`, ESCSUITE-588). With `{ singleFile: true }` each page is a
 * section of one document: its headings take ids prefixed with the page's
 * slug, a link to another user doc goes to that page's section or heading, and
 * a root-relative link names the hosted site, since from a file on disk it
 * would be a file path.
 */
import { Marked, Renderer, type Tokens } from 'marked'

/** Where a repo file that is not a user doc is linked: the file on GitHub, on `main`. */
export const REPO_BLOB_URL = 'https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/'

/** The folder of the user docs, relative to the repo root. */
export const USER_DOCS_DIR = 'docs/user/'

/** What a root-relative link names from the offline file: the hosted hub. */
export const HOSTED_HUB_URL = 'https://escapesuite.tech'

/** The class of the box each table is rendered in (`pages/Docs/DocPage.module.css`). */
export const TABLE_SCROLL_CLASS = 'doc-table'

export interface RenderOptions {
  /** Render for the one-file offline docs instead of the hub (ESCSUITE-588). */
  singleFile?: boolean
}

export interface RenderedUserDoc {
  /** The text of the file's one `#` heading. */
  title: string
  /** The rest of the file, as HTML. */
  html: string
  /** Repo files (relative to the root, no anchor) the page links to, each once. */
  repoLinks: string[]
}

/**
 * The hub path that publishes a user doc (`docs/user/README.md` is `/docs`,
 * `docs/user/offline.md` is `/docs/offline`), or null for any other file.
 */
export function docsPathFor(file: string): string | null {
  const match = /^docs\/user\/([a-z0-9-]+|README)\.md$/.exec(file)
  if (!match) return null
  return match[1] === 'README' ? '/docs' : `/docs/${match[1]}`
}

/** A user doc's slug in the offline file: `index` for README.md, the file name otherwise. */
function offlineSlug(file: string): string {
  const path = docsPathFor(file)
  if (path === null) throw new Error(`${file}: not a user doc`)
  return path === '/docs' ? 'index' : path.slice('/docs/'.length)
}

/** The id of a user doc's section in the offline file (`page-offline`, `page-index`). */
export function offlinePageId(file: string): string {
  return `page-${offlineSlug(file)}`
}

/** Where an anchor on a user doc lands in the offline file: a heading, or the page itself for none. */
function offlineAnchor(file: string, hash: string): string {
  return hash.length > 1 ? `#${offlineSlug(file)}--${hash.slice(1)}` : `#${offlinePageId(file)}`
}

/**
 * The anchor GitHub gives a heading with this text: lower case, with every
 * character other than a letter, mark, digit, underscore, hyphen or space
 * removed, and each space made a hyphen (github-slugger's rule).
 */
export function headingId(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const SCHEME = /^[a-z][a-z0-9+.-]*:/i
const SAFE_SCHEME = /^(?:https?|mailto):/i

/** Stand-in origins: what a link resolves against, so one that leaves it is caught. */
const REPO_ORIGIN = 'https://repo.invalid'
const HUB_ORIGIN = 'https://hub.invalid'

/**
 * Ids the hub's own layout uses (`Layout.tsx`'s `<main id="main">`, the
 * mount point in `index.html`): a heading may not take one, or the skip link
 * and the page's anchors would land on the heading instead.
 */
const RESERVED_IDS = new Set(['main', 'root'])

/**
 * A path inside the repo, resolved the way GitHub resolves a relative link in
 * `file`, or null when the link leaves the repo (`\\host/x`, which a browser
 * reads as `//host/x`).
 */
function resolveInRepo(href: string, file: string): { path: string; hash: string } | null {
  const url = new URL(href, `${REPO_ORIGIN}/${file}`)
  if (url.origin !== REPO_ORIGIN) return null
  return { path: url.pathname.slice(1), hash: url.hash }
}

/**
 * A root-relative link as the browser will read it, or null when it reaches
 * another host: `/\host` and `/<tab>/host` are both `//host` to a browser.
 */
function onHub(href: string): string | null {
  const url = new URL(href, HUB_ORIGIN)
  return url.origin === HUB_ORIGIN ? `${url.pathname}${url.search}${url.hash}` : null
}

/** The origin-relative form of a link to the hosted hub (exactly `https://escapesuite.tech`), or null for any other. */
function hostedHubPath(href: string): string | null {
  let url: URL
  try {
    url = new URL(href)
  } catch {
    return null
  }
  if (url.origin !== HOSTED_HUB_URL) return null
  // A path such as `//host` or `/\host` would leave this copy for another host: keep such a link absolute.
  return onHub(`${url.pathname}${url.search}${url.hash}`)
}

export function renderUserDoc(markdown: string, file: string, options: RenderOptions = {}): RenderedUserDoc {
  const singleFile = options.singleFile === true
  // In the one file, headings are prefixed with the page's slug; fails here for a file that has none.
  const idPrefix = singleFile ? `${offlineSlug(file)}--` : ''
  let title: string | null = null
  const repoLinks = new Set<string>()
  const idCounts = new Map<string, number>()

  /** Where a link in the file goes on the hub, or null for one left inert. */
  function hubHref(href: string): string | null {
    if (href.startsWith('#')) return singleFile ? offlineAnchor(file, href) : href
    if (SCHEME.test(href)) {
      if (!SAFE_SCHEME.test(href)) return null
      // ESCSUITE-636: the hosted hub's own links stay on whichever copy serves the page; the one file keeps them absolute.
      return singleFile ? href : (hostedHubPath(href) ?? href)
    }
    if (href.startsWith('//')) return null
    if (href.startsWith('/')) {
      const path = onHub(href)
      return path !== null && singleFile ? `${HOSTED_HUB_URL}${path}` : path
    }
    const resolved = resolveInRepo(href, file)
    if (resolved === null) return null
    const { path, hash } = resolved
    repoLinks.add(path)
    const docsPath = docsPathFor(path)
    if (docsPath === null) return `${REPO_BLOB_URL}${path}${hash}`
    return singleFile ? offlineAnchor(path, hash) : `${docsPath}${hash}`
  }

  /** GitHub's anchor for a heading, numbered from the second of the same text on (`notes-1`). */
  function uniqueId(text: string): string {
    const id = headingId(text)
    const seen = idCounts.get(id) ?? 0
    idCounts.set(id, seen + 1)
    return seen === 0 ? id : `${id}-${seen}`
  }

  const renderer = {
    heading(this: Renderer, { tokens, depth }: Tokens.Heading): string {
      const text = this.parser.parseInline(tokens, this.parser.textRenderer)
      const id = uniqueId(text)
      if (depth === 1) {
        if (title !== null) throw new Error(`${file}: more than one # heading`)
        title = text
        return ''
      }
      if (RESERVED_IDS.has(id)) throw new Error(`${file}: the heading "${text}" would take the hub's own id "${id}"`)
      return `<h${depth} id="${escapeHtml(idPrefix + id)}">${this.parser.parseInline(tokens)}</h${depth}>\n`
    },
    // Raw HTML, a block or a tag, is shown as the text it is.
    html({ text }: Tokens.HTML | Tokens.Tag): string {
      return escapeHtml(text)
    },
    // marked leaves the text inside a raw HTML element unescaped; escape it too.
    text(this: Renderer, token: Tokens.Text | Tokens.Escape): string {
      return Renderer.prototype.text.call(this, { ...token, escaped: false } as Tokens.Text)
    },
    link(this: Renderer, { href, title: linkTitle, tokens }: Tokens.Link): string {
      const inner = this.parser.parseInline(tokens)
      const target = hubHref(href)
      if (target === null) return inner
      const titleAttr = linkTitle ? ` title="${escapeHtml(linkTitle)}"` : ''
      return `<a href="${escapeHtml(target)}"${titleAttr}>${inner}</a>`
    },
    // In a box of its own, which DocPage.module.css lets scroll sideways on a
    // narrow screen, so the table keeps its table semantics.
    table(this: Renderer, token: Tokens.Table): string {
      return `<div class="${TABLE_SCROLL_CLASS}">${Renderer.prototype.table.call(this, token)}</div>\n`
    },
    image({ href }: Tokens.Image): string {
      throw new Error(`${file}: images are not supported (${href})`)
    },
  }

  const html = new Marked({ gfm: true, async: false, renderer }).parse(markdown) as string
  if (title === null) throw new Error(`${file}: no # heading`)
  return { title, html, repoLinks: [...repoLinks] }
}

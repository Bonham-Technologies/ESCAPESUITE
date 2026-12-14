import { describe, it, expect, vi } from 'vitest'
import type { Plugin } from 'vite'
import docs from 'virtual:user-docs'
import { USER_DOCS_MODULE, loadUserDocs, userDocsPlugin, type UserDocsSource } from './userDocs'
import { SUPPORTED_BROWSERS } from './routeMeta'

/**
 * ESCSUITE-558: the hub publishes `docs/user/*.md` at `/docs`, rendered at
 * build time by a Vite plugin into `virtual:user-docs`.
 */

function memorySource(files: Record<string, string>, extra: string[] = []): UserDocsSource {
  return {
    files: () => Object.keys(files),
    read: (file) => files[file],
    exists: (path) => path in files || extra.includes(path),
    absolute: (file) => `/repo/${file}`,
  }
}

type Hook = (this: unknown, ...args: unknown[]) => unknown
const hook = (plugin: Plugin, name: 'resolveId' | 'load') => plugin[name] as Hook

describe('loadUserDocs', () => {
  it('renders each doc with its hub path', () => {
    const loaded = loadUserDocs(
      memorySource({ 'docs/user/README.md': '# Docs\n\n[a](a.md)', 'docs/user/a.md': '# A\n\n[v](../VERIFY.md)' }, [
        'docs/VERIFY.md',
      ])
    )
    expect(loaded).toEqual([
      {
        file: 'docs/user/README.md',
        path: '/docs',
        title: 'Docs',
        html: '<p><a href="/docs/a">a</a></p>\n',
        repoLinks: ['docs/user/a.md'],
      },
      {
        file: 'docs/user/a.md',
        path: '/docs/a',
        title: 'A',
        html: '<p><a href="https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/docs/VERIFY.md">v</a></p>\n',
        repoLinks: ['docs/VERIFY.md'],
      },
    ])
  })

  it('fails, naming the file and the links, when a relative link points at no file', () => {
    expect(() => loadUserDocs(memorySource({ 'docs/user/a.md': '# A\n\n[x](gone.md) [y](../nope/)' }))).toThrow(
      'docs/user/a.md: links to files that do not exist: docs/user/gone.md, docs/nope/'
    )
  })

  it('passes its render options to every page (ESCSUITE-588)', () => {
    const source = memorySource({ 'docs/user/README.md': '# Docs\n\n## H\n\n[a](a.md)', 'docs/user/a.md': '# A' })
    const [index] = loadUserDocs(source, { singleFile: true })
    expect(index.html).toBe('<h2 id="index--h">H</h2>\n<p><a href="#page-a">a</a></p>\n')
    expect(loadUserDocs(source)[0].html).toBe('<h2 id="h">H</h2>\n<p><a href="/docs/a">a</a></p>\n')
  })

  it('fails on a file the hub cannot give a path', () => {
    expect(() => loadUserDocs(memorySource({ 'docs/user/Bad Name.md': '# A' }))).toThrow(
      'docs/user/Bad Name.md: a user doc is named in lower case, digits and hyphens, or README.md'
    )
  })
})

describe('userDocsPlugin', () => {
  const source = memorySource({ 'docs/user/a.md': '# A\n\nHi.' })

  it('serves virtual:user-docs and nothing else', () => {
    const plugin = userDocsPlugin(source)
    expect(hook(plugin, 'resolveId').call({}, USER_DOCS_MODULE)).toBe('\0virtual:user-docs')
    expect(hook(plugin, 'resolveId').call({}, './other')).toBeNull()
    expect(hook(plugin, 'load').call({}, '/src/other.ts')).toBeNull()
  })

  it('exports the rendered docs, and watches each file', () => {
    const addWatchFile = vi.fn()
    const code = hook(userDocsPlugin(source), 'load').call({ addWatchFile }, '\0virtual:user-docs') as string
    expect(code).toBe(`export default ${JSON.stringify(loadUserDocs(source))}`)
    expect(addWatchFile).toHaveBeenCalledWith('/repo/docs/user/a.md')
  })
})

describe('virtual:user-docs, from the repo’s docs/user/', () => {
  it('publishes the index and every guide, in file order', () => {
    expect(docs.map(({ file, path, title }) => ({ file, path, title }))).toEqual([
      { file: 'docs/user/README.md', path: '/docs', title: 'ESCAPE Suite documentation' },
      { file: 'docs/user/captions.md', path: '/docs/captions', title: 'Captions' },
      { file: 'docs/user/editing.md', path: '/docs/editing', title: 'Editing with ESCAPEARTIST' },
      { file: 'docs/user/export.md', path: '/docs/export', title: 'Exporting your video' },
      { file: 'docs/user/faq.md', path: '/docs/faq', title: 'Frequently asked questions' },
      { file: 'docs/user/getting-started.md', path: '/docs/getting-started', title: 'Getting started' },
      { file: 'docs/user/offline.md', path: '/docs/offline', title: 'Air-gapped deployment' },
      { file: 'docs/user/privacy.md', path: '/docs/privacy', title: 'What stays on your device' },
      { file: 'docs/user/recording.md', path: '/docs/recording', title: 'Recording with ESCAPECRAFT' },
      { file: 'docs/user/remove-silences.md', path: '/docs/remove-silences', title: 'Remove silences' },
    ])
  })

  // The plugin fails the load when a link points at no file, so the module
  // loading at all proves every relative link resolves; this pins that the
  // check saw them.
  it('resolves every relative link in docs/user/*.md to a file in the repo', () => {
    const links = new Set(docs.flatMap((doc) => doc.repoLinks))
    for (const link of ['docs/VERIFY.md', 'docs/THREAT-MODEL.md', 'README.md', 'docs/user/offline.md']) {
      expect(links).toContain(link)
    }
  })

  it('keeps the offline page’s anchor that README and THREAT-MODEL link to', () => {
    const offline = docs.find((doc) => doc.path === '/docs/offline')!
    expect(offline.html).toContain('<h2 id="the-shared-file-origin">')
  })

  it('names the browsers that export video, as the README and the structured data do', () => {
    const gettingStarted = docs.find((doc) => doc.path === '/docs/getting-started')!
    const [last, ...rest] = [...SUPPORTED_BROWSERS].reverse()
    expect(gettingStarted.html.replace(/\s+/g, ' ')).toContain(`which ${rest.reverse().join(', ')} and ${last} all provide`)
  })

  it('carries no script and no raw HTML', () => {
    for (const { html } of docs) {
      expect(html).not.toMatch(/<script|<img|<iframe|javascript:/i)
    }
  })
})

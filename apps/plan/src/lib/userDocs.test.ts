import { describe, it, expect, vi } from 'vitest'
import type { Plugin } from 'vite'
import userDocs from 'virtual:user-docs'
import { USER_DOCS_MODULE, loadUserDocs, userDocModule, userDocsPlugin, type UserDocsSource } from './userDocs'
import { SUPPORTED_BROWSERS } from './routeMeta'
import { DOC_VIDEOS_MANIFEST, renderDocVideo, type DocVideo } from './docVideos'
import { repoDocs as docs, repoDocsSource } from '../test/repoDocs'
import videosManifest from '../../../../docs/user/videos.json?raw'

/**
 * ESCSUITE-558: the hub publishes `docs/user/*.md` at `/docs`, rendered at
 * build time by a Vite plugin into `virtual:user-docs` and, since ESCSUITE-673,
 * one module per doc, which it imports when the doc is opened.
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

// ESCSUITE-641: a page `docs/user/videos.json` gives a how-to video.
describe('loadUserDocs with a how-to video', () => {
  const video = {
    page: 'docs/user/a.md',
    id: 'clip',
    title: 'Clip',
    src: 'https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/docs-videos-v1/clip.webm',
    bytes: 1_000_000,
    width: 1280,
    height: 720,
    poster: '/docs-media/clip/poster.png',
    captions: '/docs-media/clip/captions.vtt',
    transcript: ['Hello.'],
  }
  const files = {
    'docs/user/README.md': '# Docs\n\n[a](a.md)',
    'docs/user/a.md': '# A\n\nHi.',
    [DOC_VIDEOS_MANIFEST]: JSON.stringify({ videos: [video] }),
    'apps/plan/public/docs-media/clip/poster.png': 'png',
    'apps/plan/public/docs-media/clip/captions.vtt': 'WEBVTT\n',
  }
  const source: UserDocsSource = { ...memorySource(files), files: () => ['docs/user/README.md', 'docs/user/a.md'] }
  const plain: UserDocsSource = { ...source, exists: (path) => path !== DOC_VIDEOS_MANIFEST && source.exists(path) }

  it('puts the player at the top of the declaring page, and changes no other page', () => {
    const [index, a] = loadUserDocs(source)
    const [plainIndex, plainA] = loadUserDocs(plain)
    expect(index).toEqual(plainIndex)
    expect(a.html.startsWith('<figure>\n<video controls preload="none"')).toBe(true)
    expect(a.html.endsWith(plainA.html)).toBe(true)
    expect(Object.keys(a)).toEqual(Object.keys(plainA))
    expect(a.html).toContain('<track kind="captions" default srclang="en" label="English" src="/docs-media/clip/captions.vtt">')
    expect(a.html).toContain('<summary>Transcript: Clip</summary>')
  })

  it('shows the transcript alone in transcript mode and in the offline file', () => {
    for (const docs of [loadUserDocs(source, { videos: 'transcript' }), loadUserDocs(source, { singleFile: true, videos: 'player' })]) {
      expect(docs[1].html).toMatch(/^<details>\n<summary>Transcript: Clip<\/summary>\n<p>Hello\.<\/p>\n<\/details>\n<p>Hi\.<\/p>/)
      expect(docs[1].html).not.toMatch(/<video|poster|clip\.webm/)
    }
  })

  it('fails the load on a bad entry, naming it', () => {
    const bad = { ...source, read: (file: string) => (file === DOC_VIDEOS_MANIFEST ? JSON.stringify({ videos: [{ ...video, transcript: [] }] }) : source.read(file)) }
    expect(() => loadUserDocs(bad)).toThrow('docs/user/videos.json: video "clip" needs a transcript')
  })

  it('the plugin passes its mode on, and watches the manifest', () => {
    const addWatchFile = vi.fn()
    const code = hook(userDocsPlugin(source, { videos: 'transcript' }), 'load').call({ addWatchFile }, '\0virtual:user-docs/docs/a') as string
    const { title, html } = loadUserDocs(source, { videos: 'transcript' })[1]
    expect(html).toContain('<details>')
    expect(code).toBe(`export default ${JSON.stringify({ title, html })}`)
    expect(addWatchFile).toHaveBeenCalledWith(`/repo/${DOC_VIDEOS_MANIFEST}`)
  })
})

describe('userDocsPlugin', () => {
  const source = memorySource({ 'docs/user/a.md': '# A\n\nHi.' })

  it('serves virtual:user-docs and the docs under it, and nothing else', () => {
    const plugin = userDocsPlugin(source)
    expect(hook(plugin, 'resolveId').call({}, USER_DOCS_MODULE)).toBe('\0virtual:user-docs')
    expect(hook(plugin, 'resolveId').call({}, userDocModule('/docs/a'))).toBe('\0virtual:user-docs/docs/a')
    expect(hook(plugin, 'resolveId').call({}, './other')).toBeNull()
    expect(hook(plugin, 'resolveId').call({}, 'virtual:user-docs-other')).toBeNull()
    expect(hook(plugin, 'load').call({}, '/src/other.ts')).toBeNull()
  })

  // ESCSUITE-673: the list is in the landing bundle, so it holds no doc's text,
  // title or anything else a page shows: only how to fetch it.
  it('exports each doc’s path and an import of its own module, and watches each file', () => {
    const addWatchFile = vi.fn()
    const two = memorySource({ 'docs/user/README.md': '# Docs\n\nHello.', 'docs/user/a.md': '# A\n\nHi.' })
    const code = hook(userDocsPlugin(two), 'load').call({ addWatchFile }, '\0virtual:user-docs') as string
    expect(code).toBe(
      'export default [' +
        '{ path: "/docs", load: () => import("virtual:user-docs/docs") }, ' +
        '{ path: "/docs/a", load: () => import("virtual:user-docs/docs/a") }]'
    )
    expect(addWatchFile.mock.calls).toEqual([['/repo/docs/user/README.md'], ['/repo/docs/user/a.md']])
  })

  it('exports a doc’s title and HTML alone from its own module, and watches its file', () => {
    const addWatchFile = vi.fn()
    const code = hook(userDocsPlugin(source), 'load').call({ addWatchFile }, '\0virtual:user-docs/docs/a') as string
    expect(code).toBe('export default {"title":"A","html":"<p>Hi.</p>\\n"}')
    expect(addWatchFile.mock.calls).toEqual([['/repo/docs/user/a.md']])
  })

  it('fails on a doc that no file is published at', () => {
    expect(() => hook(userDocsPlugin(source), 'load').call({}, '\0virtual:user-docs/docs/b')).toThrow(
      'No file in docs/user/ is published at /docs/b'
    )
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

  it('serves each page its own title and HTML', async () => {
    expect(userDocs.map(({ path }) => path)).toEqual(docs.map(({ path }) => path))
    for (const [index, { load }] of userDocs.entries()) {
      const { title, html } = docs[index]
      expect((await load()).default).toEqual({ title, html })
    }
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

  // ESCSUITE-641: a page shows a video only when docs/user/videos.json gives
  // it one. Every other page is exactly what it is with no manifest at all,
  // key for key, and a page with one has its player first and is otherwise the same.
  it('puts each declared video at the top of its own page and changes nothing else', () => {
    // Every link already resolved when the plugin loaded the module; only the manifest is taken away.
    const none: UserDocsSource = { ...repoDocsSource, exists: (path) => path !== DOC_VIDEOS_MANIFEST }
    const plain = loadUserDocs(none)
    expect(none.files()).toEqual(docs.map((doc) => doc.file))
    for (const { html } of plain) expect(html).not.toMatch(/<video|<details/)

    const { videos } = JSON.parse(videosManifest) as { videos: DocVideo[] }
    // The how-to videos so far (ESCSUITE-642, 643, 644).
    expect(videos.map(({ page, id }) => [page, id])).toEqual([
      ['docs/user/getting-started.md', 'plan-open-the-tools'],
      ['docs/user/editing.md', 'artist-edit-a-video'],
      ['docs/user/export.md', 'artist-export-a-video'],
      ['docs/user/recording.md', 'craft-record-your-screen'],
    ])
    const expected = plain.map((doc) => {
      const video = videos.find(({ page }) => page === doc.file)
      return video === undefined ? doc : { ...doc, html: renderDocVideo(video, 'player') + doc.html }
    })
    expect(JSON.stringify(docs)).toBe(JSON.stringify(expected))
    expect(docs.filter(({ html }) => /<video|<details/.test(html)).map(({ file }) => file)).toEqual(videos.map(({ page }) => page).sort())
  })
})

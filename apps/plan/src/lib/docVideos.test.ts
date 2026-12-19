import { describe, it, expect } from 'vitest'
import { MAX_RELEASE_VIDEO_BYTES, RELEASE_VIDEO_SOURCES } from '../../../../scripts/release-videos.mjs'
import { DOC_VIDEOS_MANIFEST, HUB_PUBLIC_DIR, readDocVideos, renderDocVideo, type DocVideo, type DocVideoSource } from './docVideos'

/**
 * ESCSUITE-641: a /docs page may declare a how-to video in
 * `docs/user/videos.json`; the build refuses an entry the page could not show
 * as promised, and the player never loads the video before the reader presses play.
 */

const SRC = 'https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/docs-videos-v1/artist-add-text.webm'
const PAGES = ['docs/user/README.md', 'docs/user/editing.md']

const VIDEO: DocVideo = {
  page: 'docs/user/editing.md',
  id: 'artist-add-text',
  title: 'Add text in ESCAPEARTIST',
  src: SRC,
  bytes: 2_400_000,
  width: 1920,
  height: 1080,
  poster: '/docs-media/artist-add-text/poster.webp',
  captions: '/docs-media/artist-add-text/captions.vtt',
  transcript: ['Press Add Text.', 'Type your words & move them.'],
}

const CAPTIONS_FILE = `${HUB_PUBLIC_DIR}/docs-media/artist-add-text/captions.vtt`
const POSTER_FILE = `${HUB_PUBLIC_DIR}/docs-media/artist-add-text/poster.webp`

function source(videos: unknown[], files: Record<string, string> = {}): DocVideoSource {
  const all: Record<string, string> = {
    [DOC_VIDEOS_MANIFEST]: JSON.stringify({ videos }),
    [POSTER_FILE]: 'poster bytes',
    [CAPTIONS_FILE]: 'WEBVTT\n\n00:00.000 --> 00:02.000\nPress Add Text.\n',
    ...files,
  }
  return { read: (file) => all[file], exists: (path) => path in all }
}

const read = (videos: unknown[], files?: Record<string, string>) => readDocVideos(source(videos, files), PAGES)
const withVideo = (change: Partial<Record<keyof DocVideo, unknown>>) => ({ ...VIDEO, ...change })

describe('readDocVideos', () => {
  it('declares nothing when there is no manifest', () => {
    expect(readDocVideos({ read: () => '', exists: () => false }, PAGES).size).toBe(0)
  })

  it('reads a valid entry by its page', () => {
    expect([...read([VIDEO])]).toEqual([['docs/user/editing.md', VIDEO]])
  })

  it('accepts a caption file with a byte order mark or a header text', () => {
    expect(read([VIDEO], { [CAPTIONS_FILE]: '\uFEFFWEBVTT' }).size).toBe(1)
    expect(read([VIDEO], { [CAPTIONS_FILE]: 'WEBVTT - Add text\n' }).size).toBe(1)
  })

  it('refuses a manifest that is not JSON, or not one list of videos', () => {
    expect(() => readDocVideos(source([], { [DOC_VIDEOS_MANIFEST]: '{' }), PAGES)).toThrow(/videos\.json: not JSON/)
    for (const text of ['[]', '{"videos": {}}', '{"videos": [], "other": 1}']) {
      expect(() => readDocVideos(source([], { [DOC_VIDEOS_MANIFEST]: text }), PAGES)).toThrow(
        'docs/user/videos.json: must be an object with one key, "videos", a list'
      )
    }
  })

  const faults: [string, unknown, RegExp][] = [
    ['not an object', 'artist-add-text', /video entry 0 is not an object/],
    ['an unknown key (autoplay)', withVideo({ autoplay: true } as never), /"artist-add-text" has keys this page cannot honour: autoplay/],
    ['an unknown key (preload)', withVideo({ preload: 'auto' } as never), /cannot honour: preload/],
    ['no poster', (({ poster: _, ...rest }) => rest)(VIDEO), /"artist-add-text" lacks poster/],
    ['no caption track', (({ captions: _, ...rest }) => rest)(VIDEO), /lacks captions/],
    ['no transcript', (({ transcript: _, ...rest }) => rest)(VIDEO), /lacks transcript/],
    ['a bad id', withVideo({ id: 'Add Text' }), /needs an id of lower case/],
    ['an unpublished page', withVideo({ page: 'docs/user/nope.md' }), /names a page that is not a published user doc/],
    ['a page outside docs/user', withVideo({ page: 'README.md' }), /names a page that is not a published user doc/],
    ['an empty title', withVideo({ title: '  ' }), /has no title/],
    ['another host', withVideo({ src: 'https://cdn.example.com/artist-add-text.webm' }), /is not a WebM asset on a docs-videos-v<N> release/],
    ['the throwaway v0 release', withVideo({ src: SRC.replace('-v1/', '-v0/') }), /docs-videos-v<N> release/],
    ['another repository', withVideo({ src: SRC.replace('ESCAPESUITE', 'OTHER') }), /docs-videos-v<N> release/],
    ['an MP4', withVideo({ src: SRC.replace('.webm', '.mp4') }), /docs-videos-v<N> release/],
    ['a path that climbs', withVideo({ src: SRC.replace('artist-add-text', '../x') }), /docs-videos-v<N> release/],
    ['no size', withVideo({ bytes: '2 MB' }), /needs its size in bytes/],
    ['over the budget', withVideo({ bytes: MAX_RELEASE_VIDEO_BYTES + 1 }), /over the 8388608-byte budget/],
    ['no width', withVideo({ width: 0 }), /needs its width and height/],
    ['a fractional height', withVideo({ height: 720.5 }), /needs its width and height/],
    ['a poster that is not a path', withVideo({ poster: 3 }), /needs a poster at .* not 3$/],
    ['captions that are not a path', withVideo({ captions: null }), /needs a caption track at .* not null$/],
    ['a poster elsewhere', withVideo({ poster: 'https://example.com/p.webp' }), /needs a poster at \/docs-media\/artist-add-text\//],
    ['a poster in another video’s folder', withVideo({ poster: '/docs-media/other/poster.webp' }), /needs a poster at/],
    ['a poster that is not an image', withVideo({ poster: '/docs-media/artist-add-text/poster.svg' }), /needs a poster at/],
    ['a missing poster file', withVideo({ poster: '/docs-media/artist-add-text/gone.png' }), /has no poster file at apps\/plan\/public\/docs-media\/artist-add-text\/gone\.png/],
    ['captions that are not .vtt', withVideo({ captions: '/docs-media/artist-add-text/captions.srt' }), /needs a caption track at/],
    ['a missing caption file', withVideo({ captions: '/docs-media/artist-add-text/gone.vtt' }), /has no caption file at/],
    ['an empty transcript', withVideo({ transcript: [] }), /needs a transcript/],
    ['a blank paragraph', withVideo({ transcript: ['Fine.', ''] }), /needs a transcript/],
    ['a transcript that is one string', withVideo({ transcript: 'Press Add Text.' }), /needs a transcript/],
  ]
  for (const [what, entry, error] of faults) {
    it(`refuses an entry with ${what}`, () => {
      expect(() => read([entry])).toThrow(error)
    })
  }

  it('refuses a caption file that is not WebVTT', () => {
    expect(() => read([VIDEO], { [CAPTIONS_FILE]: '1\n00:00:00,000 --> 00:00:02,000\nHi\n' })).toThrow(/is not WebVTT/)
    expect(() => read([VIDEO], { [CAPTIONS_FILE]: 'WEBVTTX' })).toThrow(/is not WebVTT/)
  })

  it('refuses two videos with one id, or two on one page', () => {
    expect(() => read([VIDEO, withVideo({ page: 'docs/user/README.md' })])).toThrow('more than one video has the id "artist-add-text"')
    const second = withVideo({ id: 'second', poster: '/docs-media/second/p.png', captions: '/docs-media/second/c.vtt' })
    const files = { [`${HUB_PUBLIC_DIR}/docs-media/second/p.png`]: 'png', [`${HUB_PUBLIC_DIR}/docs-media/second/c.vtt`]: 'WEBVTT' }
    expect(() => read([VIDEO, second], files)).toThrow('docs/user/editing.md declares more than one video')
  })
})

describe('renderDocVideo', () => {
  const player = renderDocVideo(VIDEO, 'player')
  const document = new DOMParser().parseFromString(`<body>${player}</body>`, 'text/html')
  const video = document.querySelector('video')!

  it('has controls, loads nothing before play and never autoplays', () => {
    expect(video.hasAttribute('controls')).toBe(true)
    expect(video.getAttribute('preload')).toBe('none')
    expect(video.hasAttribute('autoplay')).toBe(false)
    expect(player).not.toMatch(/autoplay/i)
    expect(document.querySelectorAll('video, source, audio, iframe, img, script')).toHaveLength(1)
  })

  it('names the release asset, its poster, its size and an accessible name', () => {
    expect(video.getAttribute('src')).toBe(SRC)
    expect(video.getAttribute('poster')).toBe(VIDEO.poster)
    expect(video.getAttribute('width')).toBe('1920')
    expect(video.getAttribute('height')).toBe('1080')
    expect(video.getAttribute('style')).toBe('max-width:100%;height:auto')
    expect(video.getAttribute('aria-label')).toBe(VIDEO.title)
  })

  it('carries the captions as the default track', () => {
    const tracks = video.querySelectorAll('track')
    expect(tracks).toHaveLength(1)
    expect(tracks[0].getAttribute('kind')).toBe('captions')
    expect(tracks[0].hasAttribute('default')).toBe(true)
    expect(tracks[0].getAttribute('srclang')).toBe('en')
    expect(tracks[0].getAttribute('label')).toBe('English')
    expect(tracks[0].getAttribute('src')).toBe(VIDEO.captions)
  })

  it('links the download, with its size, and shows the transcript as page text, escaped', () => {
    const link = document.querySelector('figcaption a')!
    expect(link.getAttribute('href')).toBe(SRC)
    expect(document.querySelector('figcaption')!.textContent).toBe('Add text in ESCAPEARTIST. Download the video (WebM, 2.4 MB).')
    expect(document.querySelector('details > summary')!.textContent).toBe('Transcript: Add text in ESCAPEARTIST')
    expect([...document.querySelectorAll('details > p')].map((p) => p.textContent)).toEqual(VIDEO.transcript)
    expect(player).toContain('<p>Type your words &amp; move them.</p>')
  })

  it('escapes every value it writes', () => {
    const html = renderDocVideo({ ...VIDEO, title: '<b>"x"</b>', transcript: ['<script>1</script>'] }, 'player')
    expect(html).not.toMatch(/<b>|<script/i)
    expect(html).toContain('aria-label="&lt;b&gt;&quot;x&quot;&lt;/b&gt;"')
  })

  it('in transcript mode writes the transcript alone: no video, poster or link', () => {
    const transcript = renderDocVideo(VIDEO, 'transcript')
    expect(transcript).toBe(
      '<details>\n<summary>Transcript: Add text in ESCAPEARTIST</summary>\n<p>Press Add Text.</p>\n<p>Type your words &amp; move them.</p>\n</details>\n'
    )
    expect(player.endsWith(transcript)).toBe(true)
    expect(transcript).not.toMatch(/<video|<a |poster|https:/)
  })

  it('points only at the sources the hosted policy admits', () => {
    expect(SRC.startsWith(RELEASE_VIDEO_SOURCES[0])).toBe(true)
  })
})

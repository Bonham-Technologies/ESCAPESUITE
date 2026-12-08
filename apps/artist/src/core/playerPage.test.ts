// The offline player page (ESCSUITE-564): one HTML file that plays the video
// exported beside it, with its captions, chapters and transcript, opened from
// a folder with no server. The generator is pure; the page's own script is
// exercised by apps/e2e/tests/export/player-page.spec.ts.
import { createHash } from 'node:crypto'
import { describe, it, expect } from 'vitest'
import {
  PLAYER_SCRIPT,
  PLAYER_SCRIPT_HASH,
  PLAYER_STYLE,
  PLAYER_STYLE_HASH,
  buildPlayerPage,
  cuesInRange,
  playerPageCsp,
  type PlayerPageInput,
} from './playerPage'

const sha256 = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html')

const BASE: PlayerPageInput = {
  videoFileName: 'Talk.webm',
  title: 'Talk',
  tracks: [],
  chapters: [],
}

const TWO_TRACKS: PlayerPageInput = {
  ...BASE,
  tracks: [
    { label: 'English', language: 'en', cues: [{ start: 1.25, end: 3.5, text: 'Hello\nthere' }, { start: 4, end: 6, text: 'Bye' }] },
    { label: 'Spanish', language: 'es', cues: [{ start: 1.25, end: 3.5, text: 'Hola' }] },
  ],
  chapters: [
    { time: 0, title: 'Intro' },
    { time: 15, title: 'Setup' },
  ],
}

describe('playerPage (ESCSUITE-564)', () => {
  it('hashes its inline script and style as a browser does, so its own policy lets them run', () => {
    expect(PLAYER_SCRIPT_HASH).toBe(sha256(PLAYER_SCRIPT))
    expect(PLAYER_STYLE_HASH).toBe(sha256(PLAYER_STYLE))
    const doc = parse(buildPlayerPage(TWO_TRACKS))
    const scripts = doc.querySelectorAll('script')
    expect(scripts).toHaveLength(1)
    expect(sha256(scripts[0].textContent!)).toBe(PLAYER_SCRIPT_HASH)
    expect(sha256(doc.querySelector('style')!.textContent!)).toBe(PLAYER_STYLE_HASH)
  })

  it('carries a policy that admits no network source beyond the sibling video', () => {
    const csp = playerPageCsp()
    const directives = Object.fromEntries(
      csp.split(';').map((part) => {
        const [name, ...sources] = part.trim().split(/\s+/)
        return [name, sources]
      })
    )
    expect(directives['default-src']).toEqual(["'none'"])
    expect(directives['script-src']).toEqual([PLAYER_SCRIPT_HASH])
    expect(directives['style-src']).toEqual([PLAYER_STYLE_HASH])
    // The video beside the page: a file: URL from disk, the same server when
    // the folder is served.
    expect(directives['media-src']).toEqual(["'self'", 'file:'])
    expect(directives['base-uri']).toEqual(["'none'"])
    expect(directives['form-action']).toEqual(["'none'"])
    // Nothing else is listed, so connect-src, img-src, font-src… are 'none'.
    expect(Object.keys(directives).sort()).toEqual(
      ['base-uri', 'default-src', 'form-action', 'media-src', 'script-src', 'style-src'].sort()
    )

    const html = buildPlayerPage(BASE)
    const doc = parse(html)
    const meta = doc.querySelector('meta[http-equiv="Content-Security-Policy"]')!
    expect(meta.getAttribute('content')).toBe(csp)
    // The policy comes before the style and the script, right after the charset.
    expect(html.indexOf('Content-Security-Policy')).toBeLessThan(html.indexOf('<style'))
    expect(html.indexOf('<meta charset="utf-8">')).toBeLessThan(html.indexOf('Content-Security-Policy'))
  })

  it('plays the sibling video by its file name, escaped for a URL', () => {
    const doc = parse(buildPlayerPage({ ...BASE, videoFileName: 'My talk #1 & "more".mp4' }))
    const video = doc.querySelector('video')!
    expect(video.getAttribute('src')).toBe('My%20talk%20%231%20%26%20%22more%22.mp4')
    expect(video.hasAttribute('controls')).toBe(true)
    // What it says when the video is not beside it.
    expect(doc.getElementById('video-error')!.textContent).toContain('My talk #1 & "more".mp4')
    expect(doc.getElementById('video-error')!.hidden).toBe(true)
  })

  it('leaves out the captions controls, the chapters and the transcript when there are none', () => {
    const doc = parse(buildPlayerPage(BASE))
    expect(doc.querySelector('video')).not.toBeNull()
    expect(doc.getElementById('captions-toggle')).toBeNull()
    expect(doc.getElementById('captions-language')).toBeNull()
    expect(doc.querySelector('ol.transcript')).toBeNull()
    expect(doc.querySelector('ol.chapters')).toBeNull()
    expect(doc.querySelectorAll('h2')).toHaveLength(0)
  })

  it('lists each chapter and each cue as a button carrying its time, the first track shown', () => {
    const doc = parse(buildPlayerPage(TWO_TRACKS))
    expect(doc.title).toBe('Talk')
    expect(doc.querySelector('h1')!.textContent).toBe('Talk')

    const chapters = [...doc.querySelectorAll('ol.chapters button')]
    expect(chapters.map((b) => [b.getAttribute('data-start'), b.textContent])).toEqual([
      ['0', '0:00 Intro'],
      ['15', '0:15 Setup'],
    ])

    const lists = [...doc.querySelectorAll('ol.transcript')] as HTMLElement[]
    expect(lists.map((l) => [l.getAttribute('data-label'), l.getAttribute('lang'), l.hidden])).toEqual([
      ['English', 'en', false],
      ['Spanish', 'es', true],
    ])
    const lines = [...lists[0].querySelectorAll('button')]
    expect(lines.map((b) => [b.getAttribute('data-start'), b.getAttribute('data-end')])).toEqual([
      ['1.25', '3.5'],
      ['4', '6'],
    ])
    expect(lines[0].querySelector('.time')!.textContent).toBe('0:01')
    // The cue's line break survives, for the caption the page builds from it.
    expect(lines[0].querySelector('.cue')!.textContent).toBe('Hello\nthere')

    expect(doc.getElementById('captions-toggle')!.getAttribute('aria-pressed')).toBe('true')
    const options = [...doc.querySelectorAll('#captions-language option')]
    expect(options.map((o) => [o.getAttribute('value'), o.textContent])).toEqual([
      ['0', 'English'],
      ['1', 'Spanish'],
    ])
    expect(doc.querySelector('label[for="captions-language"]')!.textContent).toBe('Caption language')
  })

  it('offers no language menu for one track, and leaves out a language it does not know', () => {
    const doc = parse(
      buildPlayerPage({ ...BASE, tracks: [{ label: 'Captions', cues: [{ start: 0, end: 1, text: 'Hi' }] }] })
    )
    expect(doc.getElementById('captions-toggle')).not.toBeNull()
    expect(doc.getElementById('captions-language')).toBeNull()
    expect(doc.querySelector('ol.transcript')!.hasAttribute('lang')).toBe(false)
  })

  it('writes every time as H:MM:SS once anything is an hour in', () => {
    const doc = parse(
      buildPlayerPage({
        ...BASE,
        tracks: [{ label: 'Captions', cues: [{ start: 3600.5, end: 3602, text: 'Late' }] }],
        chapters: [{ time: 0, title: 'Intro' }],
      })
    )
    expect(doc.querySelector('ol.chapters button')!.textContent).toBe('0:00:00 Intro')
    expect(doc.querySelector('ol.transcript .time')!.textContent).toBe('1:00:00')
  })

  it('escapes every piece of user text, so a cue or a title cannot add markup', () => {
    const evil = '</script><script>alert(1)</script><img src=x onerror=alert(2)>"\'&'
    const html = buildPlayerPage({
      videoFileName: 'v.webm',
      title: evil,
      tracks: [{ label: evil, language: 'en', cues: [{ start: 0, end: 1, text: evil }] }, { label: evil, cues: [] }],
      chapters: [{ time: 0, title: evil }],
    })
    const doc = parse(html)
    expect(doc.querySelectorAll('script')).toHaveLength(1)
    expect(doc.querySelectorAll('img')).toHaveLength(0)
    expect(doc.title).toBe(evil)
    expect(doc.querySelector('h1')!.textContent).toBe(evil)
    expect(doc.querySelector('ol.transcript .cue')!.textContent).toBe(evil)
    expect(doc.querySelector('ol.transcript')!.getAttribute('data-label')).toBe(evil)
    expect(doc.querySelector('ol.chapters button')!.textContent).toBe(`0:00 ${evil}`)
    expect(doc.querySelector('#captions-language option')!.textContent).toBe(evil)
  })

  it('falls back to a plain title when the project has none', () => {
    expect(parse(buildPlayerPage({ ...BASE, title: '  ' })).title).toBe('Video')
  })
})

describe('cuesInRange (ESCSUITE-564)', () => {
  const cues = [
    { start: 0, end: 2, text: 'a' },
    { start: 3, end: 6, text: 'b' },
    { start: 8, end: 9, text: 'c' },
    { start: 9, end: 12, text: 'd' },
  ]

  it('keeps the cues inside the exported range, timed from its start and cut at its edges', () => {
    expect(cuesInRange(cues, { start: 4, end: 10 })).toEqual([
      { start: 0, end: 2, text: 'b' },
      { start: 4, end: 5, text: 'c' },
      { start: 5, end: 6, text: 'd' },
    ])
  })

  it('keeps them as they are over a range from zero', () => {
    expect(cuesInRange(cues, { start: 0, end: 20 })).toEqual(cues)
  })

  it('drops a cue that only touches an edge', () => {
    expect(cuesInRange(cues, { start: 2, end: 3 })).toEqual([])
  })
})

import { describe, it, expect } from 'vitest'
import { REPO_BLOB_URL, TABLE_SCROLL_CLASS, docsPathFor, headingId, renderUserDoc } from './markdown'

/**
 * ESCSUITE-558: the hub publishes the Markdown in `docs/user/` at `/docs`. The
 * same files are what GitHub shows, so the renderer keeps GitHub's heading
 * anchors and turns the files' relative links into links that work on the hub.
 * The files are the repo's own, but the renderer still treats them as text: no
 * raw HTML and no script URL reaches the page.
 */

const html = (md: string, file = 'docs/user/page.md') => renderUserDoc(`# Title\n\n${md}`, file).html

describe('renderUserDoc: the title', () => {
  it('takes the page title from the one # heading and leaves it out of the body', () => {
    const doc = renderUserDoc('# Getting *started*\n\nHello.', 'docs/user/getting-started.md')
    expect(doc.title).toBe('Getting started')
    expect(doc.html).toBe('<p>Hello.</p>\n')
  })

  it('fails, naming the file, without a # heading', () => {
    expect(() => renderUserDoc('## Not a title', 'docs/user/x.md')).toThrow('docs/user/x.md: no # heading')
  })

  it('fails, naming the file, with a second # heading', () => {
    expect(() => renderUserDoc('# One\n\n# Two', 'docs/user/x.md')).toThrow('docs/user/x.md: more than one # heading')
  })
})

describe('renderUserDoc: raw HTML is text, never markup', () => {
  it('escapes a script element', () => {
    const out = html('Before <script>alert(1)</script> after')
    expect(out).not.toContain('<script')
    expect(out).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
  })

  it('escapes block HTML and inline tags', () => {
    const out = html('<div onclick="x()">hi</div>\n\nA <img src=x onerror=alert(1)> b')
    expect(out).not.toMatch(/<div|<img/)
    expect(out).toContain('&lt;div onclick=&quot;x()&quot;&gt;hi&lt;/div&gt;')
    expect(out).toContain('&lt;img src=x onerror=alert(1)&gt;')
  })

  it('escapes the text inside a raw HTML element as well', () => {
    expect(html('<script>a<b</script>')).not.toContain('a<b')
  })

  it('keeps entity references and code as the reader wrote them', () => {
    expect(html('AT&T &copy; `<b>` 1 < 2')).toBe('<p>AT&amp;T &copy; <code>&lt;b&gt;</code> 1 &lt; 2</p>\n')
  })

  it('refuses images, which the hub does not serve from the repo yet', () => {
    expect(() => html('![demo](../media/demo.gif)')).toThrow('docs/user/page.md: images are not supported (../media/demo.gif)')
  })
})

describe('renderUserDoc: links', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['http://example.com', 'http://example.com'],
    ['mailto:someone@example.com', 'mailto:someone@example.com'],
    ['#the-shared-file-origin', '#the-shared-file-origin'],
    ['/limitations', '/limitations'],
  ])('keeps %s', (href, out) => {
    expect(html(`[x](${href})`)).toContain(`<a href="${out}">x</a>`)
  })

  it.each([
    ['offline.md', '/docs/offline'],
    ['offline.md#the-shared-file-origin', '/docs/offline#the-shared-file-origin'],
    ['./getting-started.md', '/docs/getting-started'],
    ['README.md', '/docs'],
    ['README.md#more', '/docs#more'],
    ['../VERIFY.md', `${REPO_BLOB_URL}docs/VERIFY.md`],
    ['../VERIFY.md#on-a-machine-with-no-internet', `${REPO_BLOB_URL}docs/VERIFY.md#on-a-machine-with-no-internet`],
    ['../../README.md#self-hosting', `${REPO_BLOB_URL}README.md#self-hosting`],
    ['../../apps/e2e/tests/journeys/', `${REPO_BLOB_URL}apps/e2e/tests/journeys/`],
    ['sub/page.md', `${REPO_BLOB_URL}docs/user/sub/page.md`],
    ['notes.txt', `${REPO_BLOB_URL}docs/user/notes.txt`],
  ])('points the relative link %s at %s', (href, out) => {
    expect(html(`[x](${href})`)).toContain(`<a href="${out}">x</a>`)
  })

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,hi',
    'vbscript:x',
    'file:///etc/passwd',
    '//evil.example/x',
    // A browser reads each of these as //evil.example: a backslash is a slash
    // and a tab is dropped.
    '/\\evil.example/x',
    '</\t/evil.example/x>',
    // Markdown unescapes `\\\\` to `\\`, so this is the URL `\\evil.example/x`.
    '\\\\\\\\evil.example/x',
  ])(
    'leaves %s inert: its text, with no link',
    (href) => {
      const out = html(`[click *me*](${href})`)
      expect(out).toBe('<p>click <em>me</em></p>\n')
    }
  )

  it('writes a root-relative link as the browser reads it', () => {
    expect(html('[x](</\tlimitations>)')).toContain('<a href="/limitations">x</a>')
  })

  it('keeps a link title, escaped', () => {
    expect(html('[x](https://example.com "A \\"quoted\\" title")')).toContain(
      '<a href="https://example.com" title="A &quot;quoted&quot; title">x</a>'
    )
  })

  it('escapes the URL it writes', () => {
    expect(html('<https://example.com/?a=1&b="2">')).toContain('href="https://example.com/?a=1&amp;b=&quot;2&quot;"')
  })

  it('links bare URLs as GitHub does', () => {
    expect(html('See https://escapesuite.tech/limitations.')).toContain(
      '<a href="https://escapesuite.tech/limitations">https://escapesuite.tech/limitations</a>'
    )
  })

  it('lists the repo files the page links to, without their anchors', () => {
    const doc = renderUserDoc(
      '# T\n\n[a](../VERIFY.md#x) [b](offline.md#y) [c](https://example.com) [d](#z) [e](../VERIFY.md)',
      'docs/user/README.md'
    )
    expect(doc.repoLinks).toEqual(['docs/VERIFY.md', 'docs/user/offline.md'])
  })
})

describe('renderUserDoc: heading anchors, as GitHub makes them', () => {
  it('gives each heading the id GitHub gives it', () => {
    const out = html('## The shared `file://` origin\n\n### Installing the models without a network: not documented')
    expect(out).toContain('<h2 id="the-shared-file-origin">The shared <code>file://</code> origin</h2>')
    expect(out).toContain(
      '<h3 id="installing-the-models-without-a-network-not-documented">Installing the models without a network: not documented</h3>'
    )
  })

  it.each(['Main', 'root'])('fails, naming the file, on a heading that would take the hub\'s id (%s)', (heading) => {
    expect(() => renderUserDoc(`# T\n\n## ${heading}\n`, 'docs/user/x.md')).toThrow(/docs\/user\/x\.md: the heading/)
  })

  it('numbers repeated headings, counting the title', () => {
    const doc = renderUserDoc('# Notes\n\n## Notes\n\n## Notes', 'docs/user/x.md')
    expect(doc.html).toBe('<h2 id="notes-1">Notes</h2>\n<h2 id="notes-2">Notes</h2>\n')
  })

  it('starts the count again for each page', () => {
    renderUserDoc('# A\n\n## Same', 'docs/user/a.md')
    expect(renderUserDoc('# B\n\n## Same', 'docs/user/b.md').html).toContain('id="same"')
  })

  it.each([
    ['Choose a build', 'choose-a-build'],
    ['The offline single-file builds (recommended)', 'the-offline-single-file-builds-recommended'],
    ['AT&T and <b>', 'att-and-b'],
    ['Ünïcode & émoji 🎬', 'ünïcode--émoji-'],
    ['snake_case and 3.5', 'snake_case-and-35'],
  ])('slugs %s as %s', (text, id) => {
    expect(headingId(text)).toBe(id)
  })
})

describe('renderUserDoc: tables', () => {
  it('puts each table in a box of its own, which scrolls sideways on a narrow screen', () => {
    const out = html('| a | b |\n|---|---|\n| `c` | d |')
    expect(out).toMatch(new RegExp(`^<div class="${TABLE_SCROLL_CLASS}"><table>[\\s\\S]*</table>\\n</div>\\n$`))
    expect(out).toContain('<td><code>c</code></td>')
  })
})

describe('docsPathFor', () => {
  it.each([
    ['docs/user/README.md', '/docs'],
    ['docs/user/getting-started.md', '/docs/getting-started'],
    ['docs/user/offline.md', '/docs/offline'],
    ['docs/user/sub/page.md', null],
    ['docs/VERIFY.md', null],
    ['docs/user/notes.txt', null],
  ])('%s → %s', (file, path) => {
    expect(docsPathFor(file)).toBe(path)
  })
})

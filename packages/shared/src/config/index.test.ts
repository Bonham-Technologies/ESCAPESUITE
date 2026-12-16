import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest'
import {
  isEmbedded,
  isFileOrigin,
  BUILD_MODE,
  ANALYTICS_ENABLED,
  appVersionLabel,
  limitationsUrl,
  docsUrl,
  OFFLINE_DOCS_FILE,
  OFFLINE_DOCS_NOTE,
  HOSTED_SITE_URL,
  isSaaSMode,
  isStandaloneMode,
  EDITOR_URL,
  editorUrl,
  editorUrlIsRelative,
  parseHostOrigin,
  resetHostOriginWarning,
} from './index'

describe('build mode', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('defaults to saas when VITE_BUILD_MODE is unset', () => {
    expect(BUILD_MODE).toBe('saas')
    expect(isSaaSMode()).toBe(true)
    expect(isStandaloneMode()).toBe(false)
  })

  it('reads standalone from VITE_BUILD_MODE', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'standalone')
    vi.resetModules()
    const config = await import('./index')

    expect(config.BUILD_MODE).toBe('standalone')
    expect(config.isSaaSMode()).toBe(false)
    expect(config.isStandaloneMode()).toBe(true)
  })
})

// ESCSUITE-608: the intranet build (`pnpm build:intranet`) sets
// VITE_ANALYTICS=off. Unset or empty means on, because Vercel's build never
// sets it.
describe('the analytics switch (ESCSUITE-608)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('is on when VITE_ANALYTICS is unset', () => {
    expect(ANALYTICS_ENABLED).toBe(true)
  })

  it.each([
    ['', true],
    ['on', true],
    ['off', false],
  ])('VITE_ANALYTICS=%j turns analytics %s in the hosted build', async (value, enabled) => {
    vi.stubEnv('VITE_ANALYTICS', value)
    vi.resetModules()
    const config = await import('./index')

    expect(config.ANALYTICS_ENABLED).toBe(enabled)
    // The switch changes nothing else: the layout, links and labels stay hosted.
    expect(config.isSaaSMode()).toBe(true)
    expect(config.docsUrl('offline')).toBe('/docs/offline')
  })

  it('is off in the standalone build whatever VITE_ANALYTICS says', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'standalone')
    vi.stubEnv('VITE_ANALYTICS', 'on')
    vi.resetModules()
    const config = await import('./index')

    expect(config.ANALYTICS_ENABLED).toBe(false)
  })
})

describe('appVersionLabel (ESCSUITE-369)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('names the app and its version in the hosted build', () => {
    expect(appVersionLabel('ESCAPECRAFT', '2.18.27')).toBe('ESCAPECRAFT v2.18.27')
  })

  it('says the standalone build is the offline file', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'standalone')
    vi.resetModules()
    const config = await import('./index')

    expect(config.appVersionLabel('ESCAPEARTIST', '2.18.27')).toBe('ESCAPEARTIST v2.18.27 · offline file')
  })
})

describe('limitationsUrl (ESCSUITE-529)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('points at the hub page on this site in the hosted build', () => {
    expect(limitationsUrl('check-it-yourself')).toBe('/limitations#check-it-yourself')
  })

  it('points at the hosted site from the offline file, where /limitations would be a file path', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'standalone')
    vi.resetModules()
    const config = await import('./index')

    expect(HOSTED_SITE_URL).toBe('https://escapesuite.tech')
    expect(config.limitationsUrl('network-readout')).toBe('https://escapesuite.tech/limitations#network-readout')
  })
})

describe('docsUrl (ESCSUITE-586)', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('points at the docs page on this site in the hosted build', () => {
    expect(docsUrl('recording')).toBe('/docs/recording')
  })

  it('points at the hosted site from the offline file, where /docs would be a file path', async () => {
    vi.stubEnv('VITE_BUILD_MODE', 'standalone')
    vi.resetModules()
    const config = await import('./index')

    expect(config.docsUrl('editing')).toBe('https://escapesuite.tech/docs/editing')
  })
})

// ESCSUITE-588: the release carries every guide in one offline file, and the
// offline builds' help sheets say so, since their "Full guide" link needs a network.
describe('OFFLINE_DOCS_NOTE (ESCSUITE-588)', () => {
  it('names the release file, as standalone-release.yml publishes it', () => {
    expect(OFFLINE_DOCS_FILE).toBe('ESCAPESUITE-docs-<version>.html')
  })

  it('says where to find it: the same GitHub release as the offline file', () => {
    expect(OFFLINE_DOCS_NOTE).toBe(
      'No internet? The full guide is also one offline file on the same GitHub release: ESCAPESUITE-docs-<version>.html.'
    )
  })
})

describe('isEmbedded', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is false at top level (window.parent === window)', () => {
    expect(isEmbedded()).toBe(false)
  })

  it('is true when window.parent is a different object', () => {
    const originalParent = window.parent
    try {
      Object.defineProperty(window, 'parent', {
        value: {},
        configurable: true,
      })
      expect(isEmbedded()).toBe(true)
    } finally {
      Object.defineProperty(window, 'parent', {
        value: originalParent,
        configurable: true,
      })
    }
  })

  it('does not throw when window is undefined', async () => {
    vi.resetModules()
    vi.stubGlobal('window', undefined)
    const { isEmbedded: isEmbeddedNoWindow } = await import('./index')
    expect(() => isEmbeddedNoWindow()).not.toThrow()
    expect(isEmbeddedNoWindow()).toBe(false)
  })
})

describe('isFileOrigin', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('is false on an http origin', () => {
    expect(isFileOrigin()).toBe(false)
  })

  it('is true when the document was opened from disk (file:)', () => {
    vi.stubGlobal('location', { protocol: 'file:' })
    expect(isFileOrigin()).toBe(true)
  })

  it('is false for https and does not throw when window is undefined', async () => {
    vi.stubGlobal('location', { protocol: 'https:' })
    expect(isFileOrigin()).toBe(false)
    vi.resetModules()
    vi.stubGlobal('window', undefined)
    const { isFileOrigin: noWindow } = await import('./index')
    expect(noWindow()).toBe(false)
  })
})

describe('EDITOR_URL', () => {
  it('defaults to /artist/', () => {
    expect(EDITOR_URL).toBe('/artist/')
  })
})

describe('editorUrl', () => {
  it('returns bare EDITOR_URL with no params', () => {
    expect(editorUrl()).toBe('/artist/')
  })

  it('builds a query string from params', () => {
    expect(editorUrl({ loadVideo: 'abc 1' })).toBe('/artist/?loadVideo=abc+1')
  })
})

describe('VITE_EDITOR_URL override', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it('uses the override when it has a trailing slash', async () => {
    vi.stubEnv('VITE_EDITOR_URL', 'https://example.com/editor/')
    vi.resetModules()
    const { EDITOR_URL: overriddenUrl } = await import('./index')
    expect(overriddenUrl).toBe('https://example.com/editor/')
  })

  it('normalises the override to end with a single slash', async () => {
    vi.stubEnv('VITE_EDITOR_URL', 'https://example.com/editor')
    vi.resetModules()
    const { EDITOR_URL: overriddenUrl } = await import('./index')
    expect(overriddenUrl).toBe('https://example.com/editor/')
  })

  it('collapses several trailing slashes down to one', async () => {
    vi.stubEnv('VITE_EDITOR_URL', 'https://example.com/editor//')
    vi.resetModules()
    const { EDITOR_URL: overriddenUrl } = await import('./index')
    expect(overriddenUrl).toBe('https://example.com/editor/')
  })

  it('normalises an absolute URL with no trailing slash', async () => {
    vi.stubEnv('VITE_EDITOR_URL', 'https://host/editor')
    vi.resetModules()
    const { EDITOR_URL: overriddenUrl } = await import('./index')
    expect(overriddenUrl).toBe('https://host/editor/')
  })
})

describe('parseHostOrigin', () => {
  let warn: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  })

  afterEach(() => {
    warn.mockRestore()
    resetHostOriginWarning()
  })

  it('returns null when the parameter is absent', () => {
    expect(parseHostOrigin('')).toBeNull()
    expect(parseHostOrigin('?title=Demo')).toBeNull()
  })

  it('accepts a bare https origin', () => {
    expect(parseHostOrigin('?hostOrigin=https%3A%2F%2Fhost.example')).toBe('https://host.example')
  })

  it('accepts an origin carrying an explicit port', () => {
    expect(parseHostOrigin('?hostOrigin=http%3A%2F%2Flocalhost%3A5173')).toBe(
      'http://localhost:5173'
    )
  })

  // ESCSUITE-176 (probe m4): a host is as likely to build this parameter from
  // `location.href` or a routed URL as to type a bare origin, so a trailing
  // slash or a path is normalised down to the origin rather than silently
  // degrading the embed's postMessage traffic to '*'.
  it('normalises a value that carries a path down to its origin', () => {
    expect(parseHostOrigin('?hostOrigin=https%3A%2F%2Fhost.example%2Fapp')).toBe(
      'https://host.example'
    )
  })

  it('normalises a value with a trailing slash down to its origin', () => {
    expect(parseHostOrigin('?hostOrigin=https%3A%2F%2Fhost.example%2F')).toBe(
      'https://host.example'
    )
  })

  it('does not warn for a value that merely carries a path', () => {
    parseHostOrigin('?hostOrigin=https%3A%2F%2Fhost.example%2Fapp')

    expect(warn).not.toHaveBeenCalled()
  })

  it('rejects a value that is not a URL at all', () => {
    expect(parseHostOrigin('?hostOrigin=host.example')).toBeNull()
  })

  it('rejects an opaque-origin scheme', () => {
    expect(parseHostOrigin('?hostOrigin=data%3Atext%2Fhtml%2Chi')).toBeNull()
  })

  // NIT 13: a non-opaque origin on a scheme no real host is ever served from
  // (ws:, ftp:, …) used to pass the `origin !== 'null'` guard alone — safe in
  // practice (no document has that origin to receive the post, so it fails
  // closed) but not a scheme the protocol restriction should let through.
  it('rejects a non-opaque origin whose scheme is not http or https', () => {
    expect(parseHostOrigin('?hostOrigin=ws%3A%2F%2Fhost.example')).toBeNull()
  })

  it('warns once for an invalid value', () => {
    parseHostOrigin('?hostOrigin=nonsense')
    parseHostOrigin('?hostOrigin=also-nonsense')

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('hostOrigin')
  })

  it('does not warn for a valid or absent value', () => {
    parseHostOrigin('')
    parseHostOrigin('?hostOrigin=https%3A%2F%2Fhost.example')

    expect(warn).not.toHaveBeenCalled()
  })

  // ESCSUITE-199: a host that interpolated an undefined variable into its
  // iframe URL produces exactly this shape — present key, no usable value —
  // and the doc comment above promises a warning for every unusable value,
  // not only one `new URL()` throws on. The `!value` short-circuit used to
  // treat "present but empty" the same as "absent" and return null with no
  // warning at all, leaving a misconfigured host silent.
  it('warns for a present-but-empty hostOrigin value', () => {
    expect(parseHostOrigin('?hostOrigin=')).toBeNull()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('hostOrigin')
  })

  it('warns for a valueless hostOrigin key', () => {
    expect(parseHostOrigin('?hostOrigin')).toBeNull()

    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0][0]).toContain('hostOrigin')
  })

  it('does not warn when the parameter is absent entirely', () => {
    parseHostOrigin('?title=Demo')

    expect(warn).not.toHaveBeenCalled()
  })
})

describe('editorUrlIsRelative', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  const relativeFor = async (value?: string): Promise<boolean> => {
    if (value !== undefined) vi.stubEnv('VITE_EDITOR_URL', value)
    vi.resetModules()
    const { editorUrlIsRelative: fresh } = await import('./index')
    return fresh()
  }

  it('is true for the default, when VITE_EDITOR_URL is unset', () => {
    expect(editorUrlIsRelative()).toBe(true)
  })

  it('is true for a root-absolute path', async () => {
    expect(await relativeFor('/artist/')).toBe(true)
  })

  it('is true for a document-relative path', async () => {
    expect(await relativeFor('artist/')).toBe(true)
  })

  it('is true for a value that is not a URL at all', async () => {
    expect(await relativeFor('not a url')).toBe(true)
  })

  it('is true for an absolute URL on a scheme other than http(s)', async () => {
    expect(await relativeFor('ftp://editor.example/')).toBe(true)
  })

  it('is false for an absolute https origin', async () => {
    expect(await relativeFor('https://editor.example')).toBe(false)
  })

  it('is false for an absolute http URL with a path', async () => {
    expect(await relativeFor('http://editor.example/path/')).toBe(false)
  })
})

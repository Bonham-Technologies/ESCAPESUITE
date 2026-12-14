import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string
  dependencies: { playwright: string }
}

const captured = (re: RegExp): string[] => [...readme.matchAll(re)].map((m) => m[1])
const stale = (shown: string[], current: string): string[] =>
  shown.filter((v) => v !== current && !v.startsWith('<'))

describe('README sample version output', () => {
  it('never hard-codes a Playwright version other than the pinned one', () => {
    const shown = captured(/"playwrightVersion":\s*"([^"]+)"/g)
    expect(shown.length).toBeGreaterThan(0)
    expect(stale(shown, pkg.dependencies.playwright)).toEqual([])
  })

  it('never hard-codes a kit version other than the current one', () => {
    const shown = captured(/"kitVersion":\s*"([^"]+)"/g)
    expect(shown.length).toBeGreaterThan(0)
    expect(stale(shown, pkg.version)).toEqual([])
  })

  it('names the pinned Playwright version wherever the prose states it', () => {
    // "The pinned version is **Playwright X**" and "resolves `playwright@X`". Historical
    // measurements ("measured … on Playwright 1.63.0") are deliberately not matched.
    const shown = [
      ...captured(/\*\*Playwright ([^*]+)\*\*/g),
      ...captured(/`playwright@([^`]+)`/g),
    ]
    expect(shown.length).toBeGreaterThan(0)
    expect(stale(shown, pkg.dependencies.playwright)).toEqual([])
  })

  it('never names a kit tarball for a version other than the current one', () => {
    expect(stale(captured(/escapesuite-headless-artist-([^\s/]+?)\.tgz/g), pkg.version)).toEqual([])
  })
})

import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string
  dependencies: { playwright: string }
}

describe('README sample version output', () => {
  it('never hard-codes a Playwright version other than the pinned one', () => {
    const shown = [...readme.matchAll(/"playwrightVersion":\s*"([^"]+)"/g)].map((m) => m[1])
    expect(shown.length).toBeGreaterThan(0)
    for (const v of shown) expect(v === pkg.dependencies.playwright || v.startsWith('<')).toBe(true)
  })

  it('never hard-codes a kit version other than the current one', () => {
    const shown = [...readme.matchAll(/"kitVersion":\s*"([^"]+)"/g)].map((m) => m[1])
    expect(shown.length).toBeGreaterThan(0)
    for (const v of shown) expect(v === pkg.version || v.startsWith('<')).toBe(true)
  })
})

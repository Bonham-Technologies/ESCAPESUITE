// ESCSUITE-544: the hub's accent and square corners come from the tokens it shares with
// ESCAPECRAFT and ESCAPEARTIST (`@escapesuite/shared/theme/tokens.css`), so the three cannot
// drift apart. Read off disk: jsdom applies no stylesheets. Vitest's cwd is the package root.
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const css = readFileSync(join(process.cwd(), 'src/index.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

describe('ESCAPEPLAN theme tokens', () => {
  it('imports the shared tokens before any other rule, where CSS still allows an @import', () => {
    expect(css.trimStart()).toMatch(/^@import '@escapesuite\/shared\/theme\/tokens\.css';/)
  })

  it('takes its accent from them in both themes', () => {
    const values = (name: string) => [...css.matchAll(new RegExp(`${name}\\s*:\\s*([^;]+);`, 'g'))].map((m) => m[1])
    for (const name of ['--accent', '--accent-link']) expect(values(name), name).toEqual(['var(--suite-accent)'])
    for (const name of ['--accent-hover', '--accent-link-hover']) {
      expect(values(name), name).toEqual(['var(--suite-accent-hover)'])
    }
  })

  it('takes its button corners from them', () => {
    expect(css).toMatch(/\nbutton \{\s*border-radius: var\(--suite-radius\);/)
  })
})

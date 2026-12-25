// ESCSUITE-662: the colour of the frame the preview draws over the picture.
//
// Read off disk, as src/styles/themeTokens.test.ts does and for its reasons:
// jsdom applies no stylesheet. Vitest's cwd is the package root.
import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { CHROME_COLOR } from './chromeColor'

const read = (path: string) => readFileSync(join(process.cwd(), path), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')

/** Every value a stylesheet gives a custom property, in any theme. */
const valuesOf = (path: string, name: string) =>
  [...read(path).matchAll(new RegExp(`${name}\\s*:\\s*([^;]+);`, 'g'))].map(([, value]) => value)

describe('CHROME_COLOR', () => {
  it('is --accent-on-picture, which no theme changes', () => {
    expect(valuesOf('src/styles/index.css', '--accent-on-picture')).toEqual(['var(--suite-accent-deep)'])
    expect(valuesOf('../../packages/shared/src/theme/tokens.css', '--suite-accent-deep')).toEqual([CHROME_COLOR])
  })

  // The frame is drawn onto the preview's canvas after the picture. An export
  // composites its own frames (core/, workers/, headless/), so it stays clean as
  // long as nothing outside the preview can reach the modules that draw it.
  it('and the modules that draw with it are reached from the preview alone', () => {
    const importers = (module: string) =>
      readdirSync(join(process.cwd(), 'src'), { recursive: true, encoding: 'utf8' })
        .filter((path) => /\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path))
        .filter((path) => new RegExp(`(?:from|import\\()\\s*['"][^'"]*/${module}['"]`).test(read(join('src', path))))
        .sort()

    const PREVIEW = 'components/Preview'
    expect(importers('chromeColor')).toEqual([`${PREVIEW}/cropOverlay.ts`, `${PREVIEW}/selectionOverlay.ts`])
    expect(importers('selectionOverlay')).toEqual([`${PREVIEW}/PreviewPlayer.tsx`])
    expect(importers('cropOverlay')).toEqual([`${PREVIEW}/CropHandles.tsx`, `${PREVIEW}/PreviewPlayer.tsx`])
  })
})

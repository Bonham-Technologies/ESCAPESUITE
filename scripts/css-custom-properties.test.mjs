/**
 * ESCSUITE-662: every custom property a stylesheet reads is one something
 * defines. A `var()` on a name nobody defines fails silently: ESCAPEARTIST's
 * "Fit to canvas" button asked for `--accent-color`, which does not exist, so
 * its hover border took the text's colour and no test noticed.
 *
 * Read per app, because a name one app defines does not exist in the others. A
 * property counts as defined by a declaration in the app's own or the shared
 * package's stylesheets, or by a script there: a quoted `'--name'` (an inline
 * style, a `setProperty` call) or a declaration in a style string. Tests do
 * not count. A shared component's stylesheet is read once for each app that
 * names the component, since the app supplies the tokens it uses.
 *
 * `var(--name, fallback)` is held to the same rule: the fallback hides a
 * misspelt name, it doesn't make the name right.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const APPS = ['plan', 'craft', 'artist']

/** Undefined on purpose: `'<repo path>: --name'` to the reason. Empty today. */
const ALLOWED = new Map([])

const isStylesheet = (path) => path.endsWith('.css')
const isScript = (path) => /\.tsx?$/.test(path) && !/\.(test|spec)\.tsx?$/.test(path)

/**
 * Comments blanked, newlines kept so line numbers hold. In a script, a `//` counts
 * at the start of a line or after a space, and a `/*` not after a word or a star:
 * `accept="video/*"` opens no comment, and would blank the code down to the next one.
 */
function withoutComments(path, text) {
  const blank = (match) => match.replace(/[^\n]/g, ' ')
  if (isStylesheet(path)) return text.replace(/\/\*[\s\S]*?\*\//g, blank)
  return text.replace(/(?<![\w*])\/\*[\s\S]*?\*\//g, blank).replace(/(^|\s)\/\/.*$/gm, blank)
}

/** Custom property names a source defines. */
function definedIn(path, text) {
  const source = withoutComments(path, text)
  const declared = [...source.matchAll(/(?:^|[{;\s])(--[\w-]+)\s*:/g)].map((m) => m[1])
  const registered = [...source.matchAll(/@property\s+(--[\w-]+)/g)].map((m) => m[1])
  // Reading or removing a property by name does not define it.
  const scripted = isScript(path)
    ? [...source.matchAll(/(?<!(?:getPropertyValue|removeProperty)\(\s*)['"`](--[\w-]+)['"`]/g)].map((m) => m[1])
    : []
  return [...declared, ...registered, ...scripted]
}

/** Every `var(--name` a source reads, with its line. */
function usedIn(path, text) {
  const source = withoutComments(path, text)
  return [...source.matchAll(/var\(\s*(--[\w-]+)/g)].map((m) => ({
    name: m[1],
    line: source.slice(0, m.index).split('\n').length,
  }))
}

/** The `var()`s in `readers` (`[path, text]` pairs) that nothing in `sources` defines. */
function undefinedProperties(readers, sources = readers) {
  const defined = new Set(sources.flatMap(([path, text]) => definedIn(path, text)))
  return readers.flatMap(([path, text]) =>
    usedIn(path, text)
      .filter(({ name }) => !defined.has(name))
      .map(({ name, line }) => ({ path, line, name }))
  )
}

/** Every stylesheet and non-test script under a folder, as `[repo path, text]`. */
function sourcesUnder(folder) {
  return readdirSync(join(root, folder), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && (isStylesheet(entry.name) || isScript(entry.name)))
    .map((entry) => join(entry.parentPath, entry.name))
    .map((path) => [relative(root, path), readFileSync(path, 'utf8')])
}

const shared = sourcesUnder('packages/shared/src')
const sources = new Map(APPS.map((app) => [app, sourcesUnder(`apps/${app}/src`)]))

/** Does the app load this shared source? Everything but a component's own stylesheet, which it must name. */
function loads(app, path) {
  if (!path.endsWith('.module.css')) return true
  const component = new RegExp(`\\b${basename(path, '.module.css')}\\b`)
  return sources.get(app).some(([own, text]) => isScript(own) && component.test(withoutComments(own, text)))
}

for (const app of APPS) {
  test(`${app}: every custom property its stylesheets read is defined`, () => {
    const own = sources.get(app)
    // Reads something: an empty glob would pass.
    assert.ok(own.filter(([path]) => isStylesheet(path)).length > 0, `no stylesheets under apps/${app}/src`)
    assert.ok(own.flatMap(([path, text]) => usedIn(path, text)).length > 50, `few var()s under apps/${app}/src`)

    const readers = [...own, ...shared.filter(([path]) => loads(app, path))]
    const missing = undefinedProperties(readers, [...own, ...shared])
      .filter(({ path, name }) => !ALLOWED.has(`${path}: ${name}`))
      .map(({ path, line, name }) => `${path}:${line} ${name}`)
    assert.deepEqual(missing, [], `undefined custom properties in ${app}`)
  })
}

test('every shared stylesheet is read for at least one app', () => {
  const unread = shared.map(([path]) => path).filter((path) => isStylesheet(path) && !APPS.some((app) => loads(app, path)))
  assert.deepEqual(unread, [])
})

test('the check itself: what counts as a definition and what is reported', () => {
  const missing = (...files) => undefinedProperties(files).map(({ line, name }) => `${line} ${name}`)
  const read = ['a.css', '.a {\n  color: var(--ink);\n}']

  assert.deepEqual(missing(read), ['2 --ink'])
  assert.deepEqual(missing(read, ['b.css', ':root { --ink: #000; }']), [])
  assert.deepEqual(missing(read, ['b.css', ':root{--ink:#000}']), [])
  assert.deepEqual(missing(read, ['b.css', "@property --ink { syntax: '<color>'; }"]), [])
  assert.deepEqual(missing(read, ['b.tsx', "<i style={{ '--ink': colour }} />"]), [])
  assert.deepEqual(missing(read, ['b.ts', "el.style.setProperty('--ink', colour)"]), [])

  // A longer name, a comment and a test file define nothing.
  assert.deepEqual(missing(read, ['b.css', ':root { --ink-muted: #000; }']), ['2 --ink'])
  assert.deepEqual(missing(read, ['b.css', '/* --ink: #000; */']), ['2 --ink'])
  assert.deepEqual(missing(read, ['b.ts', "// '--ink'"]), ['2 --ink'])
  assert.equal(isScript('b.test.tsx'), false)
  // Nor does a script that only asks for the value.
  assert.deepEqual(missing(read, ['b.ts', "getComputedStyle(el).getPropertyValue('--ink')"]), ['2 --ink'])

  // A MIME wildcard in a script opens no comment: what follows it is still read.
  const wildcard = '<input accept="video/*,audio/*" />\n'
  assert.deepEqual(missing(['a.tsx', `${wildcard}<i style={{ color: 'var(--ink)' }} />\n{/* end */}`]), ['2 --ink'])
  assert.deepEqual(missing(read, ['b.tsx', `${wildcard}<i style={{ '--ink': colour }} />\n{/* end */}`]), [])

  // Fallbacks and nested reads are held to it too.
  assert.deepEqual(missing(['a.css', '.a { color: var(--ink, red) }']), ['1 --ink'])
  assert.deepEqual(missing(['a.css', '.a { color: var(--ink, var( --paper)) }']), ['1 --ink', '1 --paper'])
})

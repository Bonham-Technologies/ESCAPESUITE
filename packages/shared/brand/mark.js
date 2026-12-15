/**
 * The ESCAPE Suite mark as a `data:` URL (ESCSUITE-613): the one encoder of
 * `escapesuite-mark.svg` (beside this file) for every place that inlines it,
 * which are the apps' `<link rel="icon">` (written by
 * `scripts/generate-icons.mjs`) and the hub header's lockup. Plain JS with no
 * imports so both the apps (through Vite) and the Node scripts can use it.
 */

/**
 * `svg` with every `<!-- … -->` comment removed. Repeats until nothing changes,
 * so a comment that only forms once an inner one is removed goes too, and
 * throws if an opening `<!--` is still left (an unclosed comment).
 *
 * @param {string} svg
 * @returns {string}
 */
export function stripComments(svg) {
  let out = svg
  let before
  do {
    before = out
    out = out.replace(/<!--[\s\S]*?-->/g, '')
  } while (out !== before)
  if (out.includes('<!--')) throw new Error('The mark has an unclosed <!-- comment.')
  return out
}

/**
 * `svg` minified for a `data:` URL: comments dropped, the whitespace between
 * tags removed, and double quotes made single so the URL can sit in a
 * double-quoted HTML attribute.
 *
 * @param {string} svg
 * @returns {string}
 */
export function markSvgForDataUri(svg) {
  return stripComments(svg)
    .replace(/>\s+</g, '><')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/"/g, "'")
}

/**
 * `svg` as a `data:image/svg+xml` URL. Only the characters that must be escaped
 * are (`%`, `<`, `>`, `#`), so `decodeURIComponent` of the payload gives back
 * {@link markSvgForDataUri}'s output.
 *
 * @param {string} svg
 * @returns {string}
 */
export function markDataUri(svg) {
  const payload = markSvgForDataUri(svg)
    .replace(/%/g, '%25')
    .replace(/</g, '%3C')
    .replace(/>/g, '%3E')
    .replace(/#/g, '%23')
  return `data:image/svg+xml,${payload}`
}

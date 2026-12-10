/**
 * ESCSUITE-555: the hub's build pre-renders each page into `<div id="root">`
 * of that page's HTML. These read that element out of the raw HTML, as a
 * crawler without JavaScript gets it.
 */

/** Where `#root` starts and ends in `html`, its opening tag and its inner HTML; null without one. */
export function rootElement(html: string): { start: number; end: number; open: string; inner: string } | null {
  const start = html.search(/<div id="root"[\s>]/)
  if (start === -1) return null
  const openEnd = html.indexOf('>', start) + 1
  const tags = /<(\/?)div\b[^>]*>/g
  tags.lastIndex = openEnd
  let depth = 1
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    depth += match[1] ? -1 : 1
    if (depth === 0) {
      return {
        start,
        end: match.index + match[0].length,
        open: html.slice(start, openEnd),
        inner: html.slice(openEnd, match.index),
      }
    }
  }
  return null
}

/** `html` with `#root` emptied, so two pages' HTML can be compared outside it. */
export function withoutPrerendered(html: string): string {
  const root = rootElement(html)
  return root ? `${html.slice(0, root.start)}<div id="root"></div>${html.slice(root.end)}` : html
}

/** Visible text of an HTML fragment: tags dropped, entities decoded, whitespace collapsed. */
export function textOf(fragment: string): string {
  // Strip tags until none is left, so a tag split by another (`<scr<b>ipt>`)
  // can't survive one pass.
  let text = fragment.replace(/<br\s*\/?>/gi, ' ')
  let previous: string
  do {
    previous = text
    text = text.replace(/<[^>]*>/g, '')
  } while (text !== previous)
  return text
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim()
}

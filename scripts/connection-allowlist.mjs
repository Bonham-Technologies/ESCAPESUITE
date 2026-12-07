/**
 * The `Connection-Allowlist` header the hosted ESCAPECRAFT and ESCAPEARTIST
 * send (ESCSUITE-512), and a parser that checks it.
 *
 * `Connection-Allowlist` (W3C Connection Allowlists, shipped in Chrome 152)
 * tells the browser which endpoints a document or worker may connect to at
 * all. The Content-Security-Policy (`scripts/hosted-csp.mjs`) already limits
 * `fetch`, WebSockets, `sendBeacon` and subresources to the site's own
 * origin, but CSP does not cover every way a page can reach the network:
 * navigations, DNS prefetch and WebRTC are outside it. The allowlist covers
 * them all, so with `(response-origin)` a CRAFT or ARTIST page can open a
 * connection to the site that served it and nowhere else. Redirects and
 * WebRTC are blocked by default and stay blocked: the value sets neither
 * `redirects=allow` nor `webrtc=allow`, and has no `report-to`, since a
 * report endpoint would itself be a network call.
 *
 * `vercel.json` sends the value on every path under `/craft/` and `/artist/`
 * (each app's page, its `sw.js` and ARTIST's decode worker; a `blob:` worker
 * inherits its page's allowlist). The hub's pages do not send it: they link
 * out to GitHub and elsewhere, and the allowlist would block those links.
 * Firefox and Safari ignore the header; the CSP still applies there.
 *
 * The header is a Structured Field (RFC 9651) List whose first member is an
 * Inner List. A value Chromium cannot parse fails closed: the page may then
 * connect to nothing at all, its own origin included. So
 * `scripts/security-headers.test.mjs` parses the committed value with
 * `parseStructuredList` below, and `scripts/verify-live-csp.mjs` parses the
 * value a deployment actually serves.
 *
 * Plain ESM with no dependencies, so `node --test` can test it and the e2e
 * suite and the post-deploy check can import it.
 */

/** The value the hosted CRAFT and ARTIST send: their own origin, nothing else. */
export const CONNECTION_ALLOWLIST = '(response-origin)'

/** The `vercel.json` `headers` sources that send it (every path under each app). */
export const CONNECTION_ALLOWLIST_SOURCES = Object.freeze(['/craft/(.*)', '/artist/(.*)'])

/**
 * A Structured Field parse error: the field is malformed and, per RFC 9651
 * section 4.2, must be ignored as a whole (Chromium fails closed instead for
 * `Connection-Allowlist`).
 */
export class StructuredFieldError extends SyntaxError {
  constructor(message, input, at) {
    super(`${message} at offset ${at} of ${JSON.stringify(input)}`)
    this.name = 'StructuredFieldError'
  }
}

const DIGIT = /[0-9]/
const ALPHA = /[A-Za-z]/
const LCALPHA = /[a-z]/
// tchar (RFC 9110 section 5.6.2) plus ":" and "/", which RFC 9651 allows after a token's first character.
const TOKEN_CHAR = /[!#$%&'*+\-.^_`|~0-9A-Za-z:/]/
const KEY_CHAR = /[a-z0-9_\-.*]/
const BASE64_CHAR = /[A-Za-z0-9+/=]/

/**
 * Parse `input` as an RFC 9651 List (section 4.2.1). Returns an array of
 * members, each either an Item `{ type, value, params }` or an Inner List
 * `{ type: 'inner-list', items, params }`; `params` is a `Map` of key to bare
 * item `{ type, value }` (a key given without a value is Boolean true).
 * Bare item types: `integer`, `decimal`, `string`, `token`, `bytes`,
 * `boolean` and `date`. Throws a `StructuredFieldError` on anything the RFC
 * calls a parse failure, and on a Display String (`%"…"`), which no header
 * here uses.
 */
export function parseStructuredList(input) {
  if (typeof input !== 'string') throw new TypeError('parseStructuredList expects a string')
  // Section 4.2: discard leading and trailing SP. (HTTP also trims HTAB off a field value.)
  const text = input.replace(/^[ \t]+|[ \t]+$/g, '')
  let pos = 0

  const fail = (message) => {
    throw new StructuredFieldError(message, input, pos)
  }
  const peek = () => text[pos]
  const skipSp = () => {
    while (text[pos] === ' ') pos++
  }
  const skipOws = () => {
    while (text[pos] === ' ' || text[pos] === '\t') pos++
  }

  function parseNumber() {
    // Section 4.2.4.
    const start = pos
    if (peek() === '-') pos++
    if (!DIGIT.test(peek() ?? '')) fail('expected a digit')
    let isDecimal = false
    let intDigits = 0
    let fracDigits = 0
    while (pos < text.length) {
      const ch = peek()
      if (DIGIT.test(ch)) {
        if (isDecimal) fracDigits++
        else intDigits++
        pos++
      } else if (ch === '.' && !isDecimal) {
        if (intDigits > 12) fail('a decimal has more than 12 integer digits')
        isDecimal = true
        pos++
      } else break
      if (!isDecimal && intDigits > 15) fail('an integer has more than 15 digits')
      if (isDecimal && fracDigits > 3) fail('a decimal has more than 3 fractional digits')
    }
    const raw = text.slice(start, pos)
    if (!isDecimal) return { type: 'integer', value: Number.parseInt(raw, 10) }
    if (fracDigits === 0) fail('a decimal ends with "."')
    return { type: 'decimal', value: Number.parseFloat(raw) }
  }

  function parseString() {
    // Section 4.2.5.
    pos++ // the opening DQUOTE
    let value = ''
    while (pos < text.length) {
      const ch = text[pos++]
      if (ch === '\\') {
        if (pos >= text.length) fail('a string ends in a lone backslash')
        const next = text[pos++]
        if (next !== '"' && next !== '\\') fail('a string escapes something other than " or \\')
        value += next
      } else if (ch === '"') {
        return { type: 'string', value }
      } else {
        const code = ch.charCodeAt(0)
        if (code < 0x20 || code > 0x7e) fail('a string holds a character outside printable ASCII')
        value += ch
      }
    }
    fail('a string has no closing quote')
  }

  function parseToken() {
    // Section 4.2.6.
    const start = pos
    pos++
    while (pos < text.length && TOKEN_CHAR.test(peek())) pos++
    return { type: 'token', value: text.slice(start, pos) }
  }

  function parseBytes() {
    // Section 4.2.7.
    pos++ // the opening ":"
    const start = pos
    while (pos < text.length && peek() !== ':') {
      if (!BASE64_CHAR.test(peek())) fail('a byte sequence holds a character outside base64')
      pos++
    }
    if (pos >= text.length) fail('a byte sequence has no closing ":"')
    const value = text.slice(start, pos)
    pos++
    return { type: 'bytes', value }
  }

  function parseBoolean() {
    // Section 4.2.8.
    pos++ // "?"
    const ch = peek()
    if (ch === '1' || ch === '0') {
      pos++
      return { type: 'boolean', value: ch === '1' }
    }
    fail('a boolean is neither ?1 nor ?0')
  }

  function parseBareItem() {
    // Section 4.2.3.1.
    const ch = peek()
    if (ch === undefined) fail('expected an item, found the end of the field')
    if (ch === '-' || DIGIT.test(ch)) return parseNumber()
    if (ch === '"') return parseString()
    if (ch === '*' || ALPHA.test(ch)) return parseToken()
    if (ch === ':') return parseBytes()
    if (ch === '?') return parseBoolean()
    if (ch === '@') {
      // Section 4.2.9: a Date is "@" and an Integer.
      pos++
      const number = parseNumber()
      if (number.type !== 'integer') fail('a date is not an integer')
      return { type: 'date', value: number.value }
    }
    if (ch === '%') fail('Display Strings are not supported by this parser')
    fail(`unexpected character ${JSON.stringify(ch)}`)
  }

  function parseKey() {
    // Section 4.2.3.3.
    const ch = peek()
    if (ch === undefined || !(ch === '*' || LCALPHA.test(ch))) fail('a parameter key must start with a lowercase letter or "*"')
    const start = pos
    while (pos < text.length && KEY_CHAR.test(peek())) pos++
    return text.slice(start, pos)
  }

  function parseParameters() {
    // Section 4.2.3.2. A repeated key keeps its last value, in its first position.
    const params = new Map()
    while (peek() === ';') {
      pos++
      skipSp()
      const key = parseKey()
      let value = { type: 'boolean', value: true }
      if (peek() === '=') {
        pos++
        value = parseBareItem()
      }
      params.set(key, value)
    }
    return params
  }

  function parseInnerList() {
    // Section 4.2.1.2.
    pos++ // "("
    const items = []
    while (pos < text.length) {
      skipSp()
      if (peek() === ')') {
        pos++
        return { type: 'inner-list', items, params: parseParameters() }
      }
      const item = parseBareItem()
      items.push({ ...item, params: parseParameters() })
      const next = peek()
      if (next !== ' ' && next !== ')') fail('inner list items must be separated by spaces')
    }
    fail('an inner list has no closing ")"')
  }

  const members = []
  while (pos < text.length) {
    if (peek() === '(') members.push(parseInnerList())
    else {
      const item = parseBareItem()
      members.push({ ...item, params: parseParameters() })
    }
    skipOws()
    if (pos >= text.length) return members
    if (peek() !== ',') fail('list members must be separated by ","')
    pos++
    skipOws()
    if (pos >= text.length) fail('the list ends with ","')
  }
  return members
}

/** An absolute URL pattern string needs at least a scheme and a host. */
const ABSOLUTE_PATTERN = /^[A-Za-z*][A-Za-z0-9+.\-*]*:\/\/[^/?#]+/

/**
 * Why `value` would not be a `Connection-Allowlist` that admits only what it
 * names, or `[]`. A malformed value (Chromium then blocks every connection)
 * and anything the browser would skip or loosen counts: no Inner List, more
 * than one list member (only the first is used), an item that is neither the
 * token `response-origin` nor an absolute URL pattern string, item
 * parameters, `redirects` or `webrtc` set to anything but `block`,
 * `report-to` (a report is a network call), and parameters the spec ignores.
 */
export function connectionAllowlistProblems(value) {
  let list
  try {
    list = parseStructuredList(value)
  } catch (error) {
    if (!(error instanceof StructuredFieldError)) throw error
    return [`not a Structured Field List (Chromium blocks every connection): ${error.message}`]
  }
  if (list.length === 0) return ['empty: the browser applies no allowlist']
  const problems = []
  if (list.length > 1) problems.push(`${list.length} list members: the browser uses only the first`)
  const [allowlist] = list
  if (allowlist.type !== 'inner-list') return [...problems, 'the first member is not an Inner List: the browser applies no allowlist']
  for (const item of allowlist.items) {
    if (item.type === 'token' && item.value === 'response-origin') {
      // The origin that served the response.
    } else if (item.type === 'string') {
      if (!ABSOLUTE_PATTERN.test(item.value)) problems.push(`"${item.value}" is not an absolute URL pattern: the browser skips it`)
    } else {
      problems.push(`${item.type} ${JSON.stringify(item.value)} is neither response-origin nor a URL pattern string: the browser skips it`)
    }
    if (item.params.size > 0) problems.push(`item parameters (${[...item.params.keys()].join(', ')}) are ignored`)
  }
  for (const [key, param] of allowlist.params) {
    if (key === 'redirects' || key === 'webrtc') {
      if (!(param.type === 'token' && param.value === 'block')) problems.push(`${key}=${JSON.stringify(param.value)} allows ${key}`)
    } else if (key === 'report-to') {
      problems.push('report-to sends violation reports, which are network calls')
    } else {
      problems.push(`the parameter ${key} is not part of Connection-Allowlist and is ignored`)
    }
  }
  return problems
}

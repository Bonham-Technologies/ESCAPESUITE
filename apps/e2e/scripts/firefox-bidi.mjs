/**
 * Drive a stock Firefox over WebDriver BiDi (ESCSUITE-736).
 *
 * Playwright can only drive its own patched Firefox, not the one Mozilla
 * ships. A stock Firefox speaks WebDriver BiDi by itself, over a WebSocket on
 * `--remote-debugging-port`, and Node has a WebSocket client, so this needs no
 * geckodriver and no package. It holds only what `firefox-esr.mjs` uses.
 *
 * Spec: https://w3c.github.io/webdriver-bidi/
 */
import { spawn } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

/** One `user_pref` line per preference. */
export function userJs(prefs) {
  return Object.entries(prefs).map(([name, value]) => `user_pref(${JSON.stringify(name)}, ${JSON.stringify(value)});\n`).join('')
}

/** Run `check` until it answers something truthy, or throw with `what`. */
export async function waitFor(what, check, timeout = 30_000, interval = 200) {
  const deadline = Date.now() + timeout
  for (;;) {
    const answer = await check()
    if (answer) return answer
    if (Date.now() > deadline) throw new Error(`Timed out after ${timeout / 1000} s waiting for ${what}`)
    await sleep(interval)
  }
}

/** The plain value of a BiDi `RemoteValue`, for the JSON strings the page functions return. */
function valueOf(result) {
  if (result.type === 'exception') throw new Error(`In the page: ${result.exceptionDetails.text}`)
  return result.result.type === 'undefined' || result.result.type === 'null' ? null : result.result.value
}

class Page {
  constructor(browser, context) {
    this.browser = browser
    this.context = context
  }

  goto(url) {
    return this.browser.send('browsingContext.navigate', { context: this.context, url, wait: 'complete' }, 60_000)
  }

  /** Call `fn` in the page with JSON arguments; answers its (awaited) JSON-able result. */
  async evaluate(fn, ...args) {
    const result = await this.browser.send('script.callFunction', {
      functionDeclaration: `async (args) => JSON.stringify(await (${fn})(...JSON.parse(args)))`,
      arguments: [{ type: 'string', value: JSON.stringify(args) }],
      target: { context: this.context },
      awaitPromise: true,
    }, 120_000)
    const value = valueOf(result)
    return value === null ? undefined : JSON.parse(value)
  }

  /** A handle on the element `fn` returns, or null. */
  async #handle(fn, ...args) {
    const result = await this.browser.send('script.callFunction', {
      functionDeclaration: `(args) => (${fn})(...JSON.parse(args))`,
      arguments: [{ type: 'string', value: JSON.stringify(args) }],
      target: { context: this.context },
      awaitPromise: false,
      resultOwnership: 'root',
    })
    return result.result?.type === 'node' ? { sharedId: result.result.sharedId } : null
  }

  /** The enabled, visible `kind` of element (a button, or a label) whose name matches the regular expression `name`. */
  find(name, kind = 'button') {
    return this.#handle((source, selector) => {
      const wanted = new RegExp(source)
      return [...document.querySelectorAll(selector)].find((e) =>
        !e.disabled && e.checkVisibility() && wanted.test((e.getAttribute('aria-label') || e.textContent.trim() || e.title).trim())) ?? null
    }, name.source, kind)
  }

  /** Click it with real (trusted) pointer input, as a user would. */
  async click(name, { kind = 'button', timeout = 30_000 } = {}) {
    const element = await waitFor(`the ${kind} ${name}`, () => this.find(name, kind), timeout)
    await this.browser.send('script.callFunction', {
      functionDeclaration: '(element) => element.scrollIntoView({ block: "center" })',
      arguments: [element],
      target: { context: this.context },
      awaitPromise: false,
    })
    await this.browser.send('input.performActions', {
      context: this.context,
      actions: [{
        type: 'pointer',
        id: 'mouse',
        actions: [
          { type: 'pointerMove', x: 0, y: 0, origin: { type: 'element', element } },
          { type: 'pointerDown', button: 0 },
          { type: 'pointerUp', button: 0 },
        ],
      }],
    })
  }

  /** Wait for text on the page that matches `pattern`, and answer the match. */
  text(pattern, timeout = 30_000) {
    return waitFor(`the text ${pattern}`, () => this.evaluate((source) => document.body.innerText.match(new RegExp(source, 'm'))?.[0], pattern.source), timeout)
  }

  async setFile(selector, file) {
    const element = await waitFor(selector, () => this.#handle((s) => document.querySelector(s), selector))
    await this.browser.send('input.setFiles', { context: this.context, element, files: [file] })
  }

  async screenshot() {
    const { data } = await this.browser.send('browsingContext.captureScreenshot', { context: this.context })
    return Buffer.from(data, 'base64')
  }
}

export class Firefox {
  #socket
  #process
  #nextId = 1
  #waiting = new Map()
  version = ''

  /** Start `binary` on a fresh profile in `folder`, with `prefs`, and open a session. It needs a display. */
  static async launch(binary, folder, prefs) {
    const profile = path.join(folder, 'profile')
    mkdirSync(profile, { recursive: true })
    writeFileSync(path.join(profile, 'user.js'), userJs(prefs))
    const firefox = new Firefox()
    const child = spawn(binary, ['--no-remote', '--profile', profile, '--remote-debugging-port=0'], {
      env: { ...process.env, MOZ_CRASHREPORTER_DISABLE: '1' },
      stdio: ['ignore', 'ignore', 'pipe'],
    })
    firefox.#process = child
    let log = ''
    const address = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Firefox did not start in 60 s:\n${log.slice(-2000)}`)), 60_000)
      child.stderr.on('data', (chunk) => {
        log = (log + chunk).slice(-20_000)
        const found = log.match(/WebDriver BiDi listening on (ws:\/\/\S+)/)
        if (found) { clearTimeout(timer); resolve(found[1]) }
      })
      child.once('error', (error) => { clearTimeout(timer); reject(error) })
      child.once('close', (code) => { clearTimeout(timer); reject(new Error(`Firefox exited with ${code}:\n${log.slice(-2000)}`)) })
    }).catch((error) => { child.kill('SIGKILL'); throw error })
    try {
      await firefox.#connect(address)
    } catch (error) {
      // The caller has no Firefox to close yet, and a child left running keeps Node alive.
      child.kill('SIGKILL')
      throw error
    }
    return firefox
  }

  async #connect(address) {
    const socket = new WebSocket(`${address}/session`)
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`No connection to ${address} in 30 s`)), 30_000)
      socket.onopen = () => { clearTimeout(timer); resolve() }
      socket.onerror = () => { clearTimeout(timer); reject(new Error(`Could not connect to ${address}`)) }
    })
    this.#socket = socket
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(data)
      const waiting = this.#waiting.get(message.id)
      if (!waiting) return
      this.#waiting.delete(message.id)
      if (message.type === 'success') waiting.resolve(message.result)
      else waiting.reject(new Error(`${waiting.method}: ${message.error}: ${message.message}`))
    }
    socket.onclose = () => {
      for (const { reject, method } of this.#waiting.values()) reject(new Error(`${method}: Firefox went away`))
      this.#waiting.clear()
    }
    const { capabilities } = await this.send('session.new', { capabilities: {} })
    this.version = capabilities.browserVersion
  }

  send(method, params, timeout = 30_000) {
    const id = this.#nextId++
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#waiting.delete(id)
        reject(new Error(`${method} did not answer in ${timeout / 1000} s`))
      }, timeout)
      const settle = (done) => (value) => { clearTimeout(timer); done(value) }
      this.#waiting.set(id, { method, resolve: settle(resolve), reject: settle(reject) })
      this.#socket.send(JSON.stringify({ id, method, params }))
    })
  }

  async newPage() {
    const { context } = await this.send('browsingContext.create', { type: 'tab' })
    await this.send('browsingContext.setViewport', { context, viewport: { width: 1280, height: 900 } })
    return new Page(this, context)
  }

  /** The tab whose address matches `url`, once there is one. */
  async pageAt(url, timeout = 30_000) {
    const { context } = await waitFor(`a tab at ${url}`, async () => {
      const { contexts } = await this.send('browsingContext.getTree', { maxDepth: 0 })
      return contexts.find((c) => url.test(c.url))
    }, timeout)
    return new Page(this, context)
  }

  async close() {
    // A Firefox that crashed has a signal in place of an exit code, and has already sent its last event.
    if (this.#process.exitCode !== null || this.#process.signalCode !== null) return
    const gone = new Promise((resolve) => this.#process.once('exit', resolve))
    await this.send('browser.close', {}, 10_000).catch(() => {})
    const timer = setTimeout(() => this.#process.kill('SIGKILL'), 10_000)
    await gone
    clearTimeout(timer)
  }
}

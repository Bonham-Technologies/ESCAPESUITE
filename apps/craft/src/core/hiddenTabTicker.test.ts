import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { HIDDEN_TAB_TICKER_SOURCE, startHiddenTabTicker } from './hiddenTabTicker'

// ESCSUITE-566, QC: a canvas the take records must keep being drawn while the
// CRAFT tab is hidden, where requestAnimationFrame stops and the page's own
// timers are throttled. A dedicated worker's timer keeps the beat.

/** A stand-in for the dedicated worker, which jsdom does not have. */
class WorkerDouble {
  static last: WorkerDouble | null = null
  static throwOnConstruct = false
  onmessage: ((event: MessageEvent) => void) | null = null
  onerror: ((event: Event) => void) | null = null
  readonly posted: unknown[] = []
  terminated = false
  readonly url: string
  constructor(url: string) {
    this.url = url
    if (WorkerDouble.throwOnConstruct) throw new Error('refused by the policy')
    WorkerDouble.last = this
  }
  postMessage(data: unknown) {
    this.posted.push(data)
  }
  terminate() {
    this.terminated = true
  }
  /** The worker's timer fired. */
  tick() {
    this.onmessage?.({ data: 0 } as MessageEvent)
  }
}

describe('startHiddenTabTicker', () => {
  const g = globalThis as unknown as Record<string, unknown>
  let savedWorker: unknown
  let createObjectURL: ReturnType<typeof vi.fn>
  let revokeObjectURL: ReturnType<typeof vi.fn>

  beforeEach(() => {
    savedWorker = g.Worker
    g.Worker = WorkerDouble
    WorkerDouble.last = null
    WorkerDouble.throwOnConstruct = false
    createObjectURL = vi.fn(() => 'blob:ticker')
    revokeObjectURL = vi.fn()
    vi.stubGlobal('URL', Object.assign(Object.create(URL), { createObjectURL, revokeObjectURL }))
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    g.Worker = savedWorker
  })

  it('ticks from a worker started from a blob: URL, at the interval asked for', () => {
    const onTick = vi.fn()
    startHiddenTabTicker(33, onTick)

    const worker = WorkerDouble.last!
    expect(worker.url).toBe('blob:ticker')
    expect(worker.posted).toEqual([33])
    worker.tick()
    worker.tick()
    expect(onTick).toHaveBeenCalledTimes(2)
    // The page's own timers are not used: they are the throttled ones.
    vi.advanceTimersByTime(1000)
    expect(onTick).toHaveBeenCalledTimes(2)
  })

  it('stop() ends the worker and lets its URL go', () => {
    const onTick = vi.fn()
    const ticker = startHiddenTabTicker(33, onTick)
    const worker = WorkerDouble.last!
    ticker.stop()

    expect(worker.terminated).toBe(true)
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:ticker')
    worker.tick()
    expect(onTick).not.toHaveBeenCalled()
  })

  it('falls back to a page timer where no worker can be started', () => {
    WorkerDouble.throwOnConstruct = true
    const onTick = vi.fn()
    const ticker = startHiddenTabTicker(50, onTick)

    expect(revokeObjectURL).toHaveBeenCalledWith('blob:ticker')
    vi.advanceTimersByTime(150)
    expect(onTick).toHaveBeenCalledTimes(3)
    ticker.stop()
    vi.advanceTimersByTime(150)
    expect(onTick).toHaveBeenCalledTimes(3)
  })

  it('falls back to a page timer when the worker fails to load', () => {
    const onTick = vi.fn()
    const ticker = startHiddenTabTicker(50, onTick)
    const worker = WorkerDouble.last!
    const preventDefault = vi.fn()
    worker.onerror!({ preventDefault } as unknown as Event)

    expect(preventDefault).toHaveBeenCalled()
    expect(worker.terminated).toBe(true)
    vi.advanceTimersByTime(100)
    expect(onTick).toHaveBeenCalledTimes(2)
    ticker.stop()
    vi.advanceTimersByTime(100)
    expect(onTick).toHaveBeenCalledTimes(2)
  })

  it('falls back to a page timer where the browser has no workers', () => {
    delete g.Worker
    const onTick = vi.fn()
    const ticker = startHiddenTabTicker(50, onTick)

    expect(createObjectURL).not.toHaveBeenCalled()
    vi.advanceTimersByTime(100)
    expect(onTick).toHaveBeenCalledTimes(2)
    ticker.stop()
  })
})

describe('the ticker worker source', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  /** Run the shipped source against a fake worker scope. */
  function runSource() {
    const scope: { onmessage: ((e: { data: unknown }) => void) | null; postMessage: ReturnType<typeof vi.fn> } = {
      onmessage: null,
      postMessage: vi.fn(),
    }
    new Function('self', 'setInterval', 'clearInterval', HIDDEN_TAB_TICKER_SOURCE)(scope, setInterval, clearInterval)
    return scope
  }

  it('posts a tick every interval it is sent, and stops on 0', () => {
    const scope = runSource()
    scope.onmessage!({ data: 40 })
    vi.advanceTimersByTime(120)
    expect(scope.postMessage).toHaveBeenCalledTimes(3)

    scope.onmessage!({ data: 0 })
    vi.advanceTimersByTime(120)
    expect(scope.postMessage).toHaveBeenCalledTimes(3)
  })
})

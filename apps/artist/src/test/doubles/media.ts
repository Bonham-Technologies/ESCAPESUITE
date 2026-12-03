// Doubles for the <video>, <img> and <audio> elements the code under test
// creates with document.createElement().
//
// jsdom creates the elements but never loads anything: duration/videoWidth/
// naturalWidth stay 0 or NaN, no loadedmetadata/load/seeked/error event ever
// fires, and play()/pause()/load() log "not implemented". Metadata extraction
// and thumbnail generation therefore hang forever against bare jsdom.
//
// This double intercepts document.createElement for those three tags, gives the
// element the metadata the test scripts, and fires the real events (through
// dispatchEvent, so both `el.onload = …` and addEventListener callers are
// served) when the code assigns `src` — or, for a seek, when it assigns
// `currentTime`. Events fire in a microtask, matching a browser's asynchrony
// without needing timers.
//
// One browser behaviour the doubles model explicitly is duration discovery:
// `SeekScript.durationAfterSeek` makes an element clamp a seek to that length
// and announce it with 'durationchange' (or, with `durationStaysUnknown`, only
// through the clamped `currentTime`), which is how a WebM with no Duration
// element gives up its real length. <video> and <audio> share that setter —
// `AudioScript` carries the same three fields as `VideoScript`, because a
// headerless WebM arrives through the audio importer too.
import { vi } from 'vitest'

/**
 * What a seek does — shared by <video> and <audio>, which model it with one
 * `currentTime` setter because one importer's headerless WebM is the other's.
 */
export interface SeekScript {
  /** Don't fire 'seeked' when currentTime is assigned (models a stalled seek). */
  stallSeek: boolean
  /**
   * The length the element only discovers once it is seeked — a WebM whose
   * container carries no Duration element reports Infinity (or 0) on
   * `loadedmetadata`, and browsers reveal the real length when a seek past the
   * end makes them scan the file.
   *
   * When set, an assignment to `currentTime` clamps to this value the way a
   * browser clamps a seek past the end (`seeks` still records the value the
   * code asked for), then — unless `durationStaysUnknown` is set — updates
   * `duration` to it and dispatches 'durationchange' before 'seeked'.
   * Leave it unset and a seek behaves as it always has: no clamp, no
   * 'durationchange', `duration` untouched.
   */
  durationAfterSeek?: number
  /**
   * With `durationAfterSeek`: the seek still clamps `currentTime`, but
   * `duration` stays as scripted and no 'durationchange' fires — a browser
   * that reveals the end only as the position the seek landed on.
   */
  durationStaysUnknown: boolean
  /**
   * Firefox's seek wedge (ESCSUITE-305): a seek to a time this answers true for
   * never completes — no 'seeked', `seeking` stays true and `readyState` drops
   * to HAVE_METADATA (1) — while a seek it answers false lands normally,
   * clearing `seeking` and restoring the scripted `readyState`. Firefox wedges
   * this way on a Cues-less WebM whose target needs a Cluster that does not
   * start with a key frame. Leave it unset and seeks behave as they always have.
   */
  wedgeSeekAt?: (time: number) => boolean
  /**
   * A slow but healthy seek (ESCSUITE-305 re-review): the seek reports
   * `seeking` true at HAVE_METADATA (1) until this many milliseconds later,
   * when it lands — `seeking` false, the scripted `readyState` back, 'seeked'
   * dispatched — on a `setTimeout`, so fake timers drive it. A seek issued
   * while one is still in flight aborts it, as the HTML seek algorithm does:
   * the earlier one never lands and only the last dispatches 'seeked'.
   */
  seekLandsAfterMs?: number
  /**
   * `seekLandsAfterMs` chosen per seek target, so one element of a source can
   * land late while another wedges (ESCSUITE-305 × ESCSUITE-313, the slot-wedge
   * pins). A number for a target makes that seek land after that many
   * milliseconds, as `seekLandsAfterMs` does; `undefined` leaves the seek to the
   * rest of the script (`seekLandsAfterMs`, then `wedgeSeekAt`).
   */
  seekLandsAfterMsAt?: (time: number) => number | undefined
}

export interface VideoScript extends SeekScript {
  videoWidth: number
  videoHeight: number
  duration: number
  readyState: number
  /** Fire 'error' instead of 'loadedmetadata'/'loadeddata' when src is set. */
  fail: boolean
  /** Fire nothing at all when src is set — a file the browser neither decodes nor rejects. */
  silent?: boolean
  /**
   * Give the element `requestVideoFrameCallback` (ESCSUITE-276). Left unset —
   * the default — the element has none, as jsdom's does not, and the frame
   * rate probe answers nothing without playing. Set, each frame callback
   * asked for while the element is playing is answered a microtask later with
   * the next of these as `mediaTime`; when the list runs out, it stops
   * answering, as a stalled element does. The list is what was *presented*:
   * a dropped frame is a gap in it, and millisecond stamps are written as
   * such (review round 2, F1).
   */
  frameTimes?: number[]
  /**
   * With `frameTimes`: the compositor's `presentedFrames` counter each frame
   * callback reports beside its `mediaTime` (ESCSUITE-276 review round 3, G1).
   * Left unset, the metadata carries none, as an engine without it.
   */
  presentedFrames?: number[]
}

export interface ImageScript {
  naturalWidth: number
  naturalHeight: number
  fail: boolean
  /** Fire nothing at all when src is set — an image the browser neither decodes nor rejects (ESCSUITE-328). */
  silent?: boolean
}

export interface AudioScript extends SeekScript {
  duration: number
  /** Fire 'error' instead of 'loadedmetadata' when src is set. */
  fail: boolean
  /** Fire nothing at all when src is set (see `VideoScript.silent`). */
  silent?: boolean
}

export interface MediaDoubleScript {
  video: Partial<VideoScript>
  image: Partial<ImageScript>
  audio: Partial<AudioScript>
}

export interface MediaDoubles {
  /** Every <video> the code under test created, oldest first. */
  readonly videos: HTMLVideoElement[]
  readonly images: HTMLImageElement[]
  readonly audios: HTMLAudioElement[]
  /** Every value assigned to a `src` of any of them, in order. */
  readonly srcAssignments: string[]
  /**
   * currentTime values assigned to videos or audios, in order — i.e. the seeks
   * requested. Both kinds push here, so a test that scripts one of them reads
   * its seeks straight off this list.
   */
  readonly seeks: number[]
  /** Change what subsequently created elements report. */
  script(next: Partial<MediaDoubleScript>): void
  uninstall(): void
}

const VIDEO_DEFAULTS: VideoScript = {
  videoWidth: 1920,
  videoHeight: 1080,
  duration: 10,
  readyState: 4,
  fail: false,
  stallSeek: false,
  durationStaysUnknown: false,
}

const IMAGE_DEFAULTS: ImageScript = { naturalWidth: 800, naturalHeight: 600, fail: false }
const AUDIO_DEFAULTS: AudioScript = {
  duration: 180,
  fail: false,
  stallSeek: false,
  durationStaysUnknown: false,
}

function own(el: object, prop: string, value: unknown): void {
  Object.defineProperty(el, prop, { value, configurable: true, writable: true })
}

/**
 * Install the element doubles. Call in beforeEach and uninstall in afterEach.
 */
export function installMediaElementDoubles(initial: Partial<MediaDoubleScript> = {}): MediaDoubles {
  let video: VideoScript = { ...VIDEO_DEFAULTS, ...initial.video }
  let image: ImageScript = { ...IMAGE_DEFAULTS, ...initial.image }
  let audio: AudioScript = { ...AUDIO_DEFAULTS, ...initial.audio }

  const videos: HTMLVideoElement[] = []
  const images: HTMLImageElement[] = []
  const audios: HTMLAudioElement[] = []
  const srcAssignments: string[] = []
  const seeks: number[] = []

  const realCreateElement = document.createElement.bind(document)

  function defineSrc(el: HTMLElement, onAssigned: () => void): void {
    let value = ''
    Object.defineProperty(el, 'src', {
      configurable: true,
      get: () => value,
      set: (next: string) => {
        value = next
        srcAssignments.push(next)
        queueMicrotask(onAssigned)
      },
    })
    // Removing the attribute empties the property, as in a browser, which is
    // how `unloadMediaElement` empties an element (ESCSUITE-538). The real
    // method is looked up on the element's prototype chain at call time, so a
    // spy on any prototype (`Element`, `HTMLVideoElement`, `HTMLImageElement`)
    // still sees the call.
    const proto = Object.getPrototypeOf(el) as Element
    own(el, 'removeAttribute', function (this: Element, name: string) {
      if (name.toLowerCase() === 'src') value = ''
      return proto.removeAttribute.call(this, name)
    })
  }

  /**
   * The seek half of a media element: one implementation for <video> and
   * <audio>, since the duration discovery both model is the same browser
   * behaviour reached through two importers.
   */
  function defineCurrentTime(el: HTMLMediaElement, s: SeekScript, readyState?: number): void {
    let currentTime = 0
    // The landing of a slow seek still in flight. A new seek aborts it, as the
    // HTML seek algorithm does ("if the element's seeking IDL attribute is
    // true, … abort that other instance"): only the last seek lands and
    // dispatches 'seeked' (ESCSUITE-370).
    let landing: ReturnType<typeof setTimeout> | undefined
    Object.defineProperty(el, 'currentTime', {
      configurable: true,
      get: () => currentTime,
      set: (next: number) => {
        // Browsers reject a non-finite seek: `currentTime` is a WebIDL double,
        // and the conversion throws a TypeError. Code that computes a seek from
        // a duration it never checked (`duration * 0.1` on an Infinity) must be
        // caught here rather than only in a real browser, where the throw
        // happens inside an event handler and leaves the promise unsettled.
        if (!Number.isFinite(next)) {
          throw new TypeError('Failed to set the currentTime property: The provided double value is non-finite.')
        }
        seeks.push(next)
        if (landing !== undefined) {
          clearTimeout(landing)
          landing = undefined
        }
        if (s.durationAfterSeek === undefined) {
          currentTime = next
        } else {
          currentTime = Math.min(next, s.durationAfterSeek)
          // Announce the discovery once. A later in-range seek — the thumbnail's,
          // say — is an ordinary seek, not a fresh discovery, so it must not
          // re-fire 'durationchange'.
          if (!s.durationStaysUnknown && el.duration !== s.durationAfterSeek) {
            own(el, 'duration', s.durationAfterSeek)
            queueMicrotask(() => el.dispatchEvent(new Event('durationchange')))
          }
        }
        const landsAfterMs = s.seekLandsAfterMsAt?.(next) ?? s.seekLandsAfterMs
        if (landsAfterMs !== undefined) {
          own(el, 'seeking', true)
          own(el, 'readyState', 1)
          landing = setTimeout(() => {
            landing = undefined
            own(el, 'seeking', false)
            own(el, 'readyState', readyState)
            el.dispatchEvent(new Event('seeked'))
          }, landsAfterMs)
          return
        }
        if (s.wedgeSeekAt) {
          const wedged = s.wedgeSeekAt(next)
          own(el, 'seeking', wedged)
          own(el, 'readyState', wedged ? 1 : readyState)
          if (wedged) return
        }
        if (!s.stallSeek) queueMicrotask(() => el.dispatchEvent(new Event('seeked')))
      },
    })
  }

  /**
   * `requestVideoFrameCallback` / `cancelVideoFrameCallback` over a scripted
   * list of presentation times, answered only while `play()` has been called
   * and `pause()` has not. `play` and `pause` stay spies.
   */
  function defineFrameCallbacks(el: HTMLVideoElement, frameTimes: number[], presentedFrames?: number[]): void {
    const pending = new Map<number, VideoFrameRequestCallback>()
    let nextHandle = 1
    let delivered = 0
    let playing = false
    const answer = (handle: number) => {
      queueMicrotask(() => {
        const callback = pending.get(handle)
        if (!callback || !playing || delivered >= frameTimes.length) return
        pending.delete(handle)
        const presented = presentedFrames?.[delivered]
        callback(performance.now(), {
          mediaTime: frameTimes[delivered++],
          presentedFrames: presented,
        } as VideoFrameCallbackMetadata)
      })
    }
    own(
      el,
      'play',
      vi.fn(() => {
        playing = true
        for (const handle of pending.keys()) answer(handle)
        return Promise.resolve()
      })
    )
    own(
      el,
      'pause',
      vi.fn(() => {
        playing = false
      })
    )
    own(el, 'requestVideoFrameCallback', (callback: VideoFrameRequestCallback) => {
      const handle = nextHandle++
      pending.set(handle, callback)
      if (playing) answer(handle)
      return handle
    })
    own(el, 'cancelVideoFrameCallback', (handle: number) => {
      pending.delete(handle)
    })
  }

  function makeVideo(): HTMLVideoElement {
    const el = realCreateElement('video') as HTMLVideoElement
    const s = { ...video }
    own(el, 'videoWidth', s.videoWidth)
    own(el, 'videoHeight', s.videoHeight)
    own(el, 'duration', s.duration)
    own(el, 'readyState', s.readyState)
    own(el, 'play', vi.fn().mockResolvedValue(undefined))
    own(el, 'pause', vi.fn())
    own(el, 'load', vi.fn())
    if (s.frameTimes) defineFrameCallbacks(el, s.frameTimes, s.presentedFrames)

    defineCurrentTime(el, s, s.readyState)

    defineSrc(el, () => {
      if (s.silent) return
      if (s.fail) {
        el.dispatchEvent(new Event('error'))
        return
      }
      el.dispatchEvent(new Event('loadedmetadata'))
      el.dispatchEvent(new Event('loadeddata'))
      el.dispatchEvent(new Event('canplay'))
    })

    videos.push(el)
    return el
  }

  function makeImage(): HTMLImageElement {
    const el = realCreateElement('img') as HTMLImageElement
    const s = { ...image }
    own(el, 'naturalWidth', s.naturalWidth)
    own(el, 'naturalHeight', s.naturalHeight)
    defineSrc(el, () => {
      if (s.silent) return
      el.dispatchEvent(new Event(s.fail ? 'error' : 'load'))
    })
    images.push(el)
    return el
  }

  function makeAudio(): HTMLAudioElement {
    const el = realCreateElement('audio') as HTMLAudioElement
    const s = { ...audio }
    own(el, 'duration', s.duration)
    own(el, 'play', vi.fn().mockResolvedValue(undefined))
    own(el, 'pause', vi.fn())
    own(el, 'load', vi.fn())
    defineCurrentTime(el, s)
    defineSrc(el, () => {
      if (s.silent) return
      el.dispatchEvent(new Event(s.fail ? 'error' : 'loadedmetadata'))
    })
    audios.push(el)
    return el
  }

  const spy = vi
    .spyOn(document, 'createElement')
    .mockImplementation(((tagName: string, options?: ElementCreationOptions) => {
      if (tagName === 'video') return makeVideo()
      if (tagName === 'img') return makeImage()
      if (tagName === 'audio') return makeAudio()
      return realCreateElement(tagName, options)
    }) as typeof document.createElement)

  return {
    videos,
    images,
    audios,
    srcAssignments,
    seeks,
    script(next) {
      if (next.video) video = { ...video, ...next.video }
      if (next.image) image = { ...image, ...next.image }
      if (next.audio) audio = { ...audio, ...next.audio }
    },
    uninstall() {
      spy.mockRestore()
    },
  }
}

/**
 * Silence jsdom's unimplemented HTMLMediaElement playback methods.
 *
 * jsdom defines play()/pause()/load() only to report "Not implemented" to the
 * virtual console, so any component that renders a real <video> and pauses it
 * — the preview player does, on every clip change — floods the test output.
 * These no-ops keep the calls harmless and the output clean.
 *
 * Install it at file scope: the calls that matter happen during
 * testing-library's own unmount, which is outside any afterEach a test file
 * owns, and each test file gets its own jsdom, so there is nothing to undo.
 */
export function installMediaPlaybackStubs(): void {
  const proto = HTMLMediaElement.prototype
  proto.play = vi.fn(() => Promise.resolve())
  proto.pause = vi.fn()
  proto.load = vi.fn()
}

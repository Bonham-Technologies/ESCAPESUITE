// Telling a wiped browser from a first visit (ESCSUITE-730)
//
// A browser can be set to delete what sites store when it closes: the DISA
// Chrome STIG's `DefaultCookiesSetting: 4`, or "delete site data when I close
// all windows". Nothing a page can ask says so. `persist()`, `persisted()`, the
// quota, the permission's state, storage buckets and `cookieStore` all answer
// the same with and without the setting.
//
// What gives it away is the browser's own HTTP cache, which that clean-up
// leaves alone. This page always leaves a note in localStorage, from a script at
// the top of each app's `index.html`: left by the app itself, it came too late,
// and a second tab opened with the first one, or a visit cut short, found a page
// in the cache with no note and looked like a wipe. So a page the
// browser already had a copy of, with no note, means the note was there and is
// gone. On a first visit the whole page comes from the network. A new
// deployment is a new page, so the sign is only there between visits to the
// same build. Every doubt reads as "not wiped": a missed warning is better than
// a false one.
//
// One doubt takes a moment to settle. When a first visit opens several tabs at
// once, a later one can find the page in the cache before the first one's note
// has reached it. But the first one had the page from the network, and says so
// in the note (`fresh`). So a tab that found none waits, and stays quiet if it
// hears that. When a wiped browser opens its last tabs again, one of them can
// find the note another has just left. So every tab follows the note: one that
// warns makes the others warn, and one that is dismissed quiets them all. That
// leaves `fresh` too, so a tab still waiting does not bring the warning back.
//
// The timing entry is one the browser keeps about this page's own load. Nothing
// is sent, and the note says nothing about the person.

import { isEmbedded } from '../config'

const NOTE_KEY = 'escapesuite-storage-note'
/**
 * The note that tells a waiting tab not to warn: this page came whole from the
 * network (a first visit, or a new build), or the person dismissed the warning.
 * The script in `index.html` leaves `kept`, which tells it nothing.
 */
const FRESH = 'fresh'
/** The note once a wipe was seen, until the person dismisses the warning. */
const WIPED = 'wiped'
/** How long to listen for a first visit in another tab before warning. */
const SETTLE_MS = 2000

declare global {
  interface Window {
    /**
     * The note as the script in `index.html` found it, before leaving one: null
     * if there was none, and not set where storage is blocked or full. It turns
     * `fresh` when another tab leaves that note while this one is open, or the
     * warning is dismissed here.
     */
    escapesuiteStorageNote?: string | null
  }
}

let wiped = false
const listeners = new Set<() => void>()

function show(value: boolean): void {
  wiped = value
  for (const listener of listeners) listener()
}

/** For the next page, and for every other open tab. */
function leaveNote(note: string): void {
  try {
    localStorage.setItem(NOTE_KEY, note)
  } catch {
    // Full since the page started. The note left before is still there.
  }
}

/**
 * Whether the browser already had this page: it used its copy without asking,
 * or the server answered that the copy is current (a 304). Either way fewer
 * bytes were sent than the page has.
 */
function browserHadThisPage(): boolean {
  const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[]
  return load !== undefined && load.encodedBodySize > 0 && load.transferSize < load.encodedBodySize
}

/**
 * Whether this app's own offline worker is in charge. It is deleted with the
 * rest, so then nothing was. The hub's worker covers the apps too, and a visit
 * to the hub brings it back, so that one says nothing.
 */
function ownWorkerInCharge(): boolean {
  const worker = navigator.serviceWorker?.controller
  return worker ? worker.scriptURL.startsWith(new URL('.', location.href).href) : false
}

/**
 * Decide from the note the page found. Call it once, before the app renders.
 * Inside a frame it never warns: there the host page looks after what is kept.
 */
export function checkForWipedStorage(): void {
  if (isEmbedded()) return
  const note = window.escapesuiteStorageNote
  if (note === undefined) return
  window.addEventListener('storage', (event) => {
    if (event.key === NOTE_KEY) show(event.newValue === WIPED)
  })
  if (note === WIPED) {
    wiped = true
  } else if (!browserHadThisPage()) {
    leaveNote(FRESH)
  } else if (note === null && !ownWorkerInCharge()) {
    setTimeout(() => {
      if (window.escapesuiteStorageNote !== null) return
      leaveNote(WIPED)
      show(true)
    }, SETTLE_MS)
  }
}

/** Whether the storage was found wiped and the person has not dismissed it. */
export function getStorageWiped(): boolean {
  return wiped
}

/** Hear the warning come or go; returns the unsubscribe. */
export function subscribeStorageWiped(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The person has read the warning: gone here, and on the next page of either app. */
export function dismissStorageWiped(): void {
  // This tab may still be waiting, and does not hear its own note.
  window.escapesuiteStorageNote = FRESH
  leaveNote(FRESH)
  show(false)
}

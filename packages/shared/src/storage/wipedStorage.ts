// Telling a wiped browser from a first visit (ESCSUITE-730)
//
// A browser can be set to delete what sites store when it closes: the DISA
// Chrome STIG's `DefaultCookiesSetting: 4`, or "delete site data when I close
// all windows". Nothing a page can ask says so. `persist()`, `persisted()`, the
// quota, the permission's state, storage buckets and `cookieStore` all answer
// the same with and without the setting.
//
// What gives it away is the browser's own HTTP cache, which that clean-up
// leaves alone. This page always leaves a note in localStorage. So a page the
// browser already had a copy of, with no note, means the note was there and is
// gone. On a first visit the whole page comes from the network. A new
// deployment is a new page, so the sign is only there between visits to the
// same build. Every doubt reads as "not wiped": a missed warning is better than
// a false one.
//
// The timing entry is one the browser keeps about this page's own load. Nothing
// is sent, and the note says nothing about the person.

import { isEmbedded } from '../config'

const NOTE_KEY = 'escapesuite-storage-note'
/** The note of a page whose storage was fine. */
const KEPT = 'kept'
/** The note once a wipe was seen, until the person dismisses the warning. */
const WIPED = 'wiped'

let wiped = false
const listeners = new Set<() => void>()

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
 * Read the note, decide, and leave a new one. Call it once, before the app
 * renders. Inside a frame it leaves the note, because a page of the same site
 * can put this page in the browser's cache that way, but never warns: there
 * the host page looks after what is kept.
 */
export function checkForWipedStorage(): void {
  try {
    const note = localStorage.getItem(NOTE_KEY)
    if (isEmbedded()) {
      if (note === null) localStorage.setItem(NOTE_KEY, KEPT)
      return
    }
    // An offline worker is wiped with the rest, so one in charge of this page
    // means nothing was. It also answers from its own copy, and can fetch a new
    // build's page before that page has ever run.
    const seen = note === WIPED || (note === null && browserHadThisPage() && !navigator.serviceWorker?.controller)
    // Written before it is believed: where nothing can be written, no note is
    // ever found, and every visit would look like a wipe.
    localStorage.setItem(NOTE_KEY, seen ? WIPED : KEPT)
    wiped = seen
  } catch {
    // Storage is blocked or full: nothing can be told.
  }
}

/** Whether the storage was found wiped and the person has not dismissed it. */
export function getStorageWiped(): boolean {
  return wiped
}

/** Hear the warning being dismissed; returns the unsubscribe. */
export function subscribeStorageWiped(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The person has read the warning: gone here, and on the next page of either app. */
export function dismissStorageWiped(): void {
  wiped = false
  try {
    localStorage.setItem(NOTE_KEY, KEPT)
  } catch {
    // Dismissed on this page at least.
  }
  for (const listener of listeners) listener()
}

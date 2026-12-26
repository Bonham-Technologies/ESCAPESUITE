import { useEffect, useState, useSyncExternalStore } from 'react'
import { limitationsUrl } from '../config'
import { dismissStorageWiped, getStorageWiped, subscribeStorageWiped } from '../storage/wipedStorage'
import styles from './StorageWipedNotice.module.css'

/** Long enough for a screen reader to have found the empty live region. */
const ANNOUNCE_AFTER_MS = 100

/**
 * The warning that the browser looks set to delete recordings and projects
 * when it closes (ESCSUITE-730). Renders nothing unless
 * `checkForWipedStorage()` found that it did so since the last visit.
 */
export function StorageWipedNotice() {
  const wiped = useSyncExternalStore(subscribeStorageWiped, getStorageWiped, getStorageWiped)
  return wiped ? <Notice /> : null
}

function Notice() {
  // The words arrive after the live region they go in, or they are not read out.
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setReady(true), ANNOUNCE_AFTER_MS)
    return () => clearTimeout(timer)
  }, [])

  return (
    <section className={styles.notice} aria-label="Saved work warning">
      <p className={styles.text} role="status">
        {ready &&
          'Your browser may delete your work when you close it: what was kept here last time is gone. Before you close it, download each recording and save each project to a file. If you cleared the data yourself, ignore this.'}
      </p>
      <a className={styles.link} href={limitationsUrl('stig-browser')} target="_blank" rel="noopener noreferrer">
        About locked-down browsers
      </a>
      <button type="button" className={styles.dismiss} onClick={dismissStorageWiped}>
        Dismiss
      </button>
    </section>
  )
}

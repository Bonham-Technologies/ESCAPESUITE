import { useEffect, useSyncExternalStore } from 'react'
import { limitationsUrl } from '../config'
import { blockedSummary, requestSummary, siteLine } from '../network/networkLog'
import { getNetworkReport, startNetworkWatch, subscribeNetworkReport } from '../network/networkWatch'
import styles from './NetworkReadout.module.css'

/**
 * "This session: N requests, all to this site", live, for CRAFT's and
 * ARTIST's help sheets (ESCSUITE-529). A native `<details>` holds the list by
 * host, so the disclosure is keyboard- and screen-reader-operable with no
 * script of its own; the blocked-attempt count and the note that this is the
 * page's own report stay visible. No live region: a count that moves with
 * every analytics beacon would talk over whatever the reader is doing.
 *
 * It makes no request: the counts come from the browser (`networkWatch.ts`),
 * and the two links only open the hub's Known limitations page, in a new tab
 * so a recording or an edit is not navigated away from.
 */
export function NetworkReadout() {
  const report = useSyncExternalStore(subscribeNetworkReport, getNetworkReport, getNetworkReport)
  // `bootstrapApp()` starts the watch at load; this covers a host that did not.
  useEffect(() => startNetworkWatch(), [])

  return (
    <div className={styles.readout}>
      <details>
        <summary>{requestSummary(report)}</summary>
        {report.sites.length > 0 ? (
          <ul aria-label="Requests by site">
            {report.sites.map((site) => (
              <li key={site.host}>{siteLine(site)}</li>
            ))}
          </ul>
        ) : (
          <p>No network requests yet.</p>
        )}
      </details>
      <p>{blockedSummary(report)}</p>
      <p>
        This is the page’s own report.{' '}
        <a href={limitationsUrl('network-readout')} target="_blank" rel="noopener noreferrer">
          What it can’t see
        </a>
        {' · '}
        <a href={limitationsUrl('check-it-yourself')} target="_blank" rel="noopener noreferrer">
          Check for yourself
        </a>
      </p>
    </div>
  )
}

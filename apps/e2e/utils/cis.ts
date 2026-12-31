import type { BrowserContext } from '@playwright/test'
import { openBrowser } from './stig'

/** ESCSUITE-737: what the `tests/cis/` specs share (`playwright.cis.config.ts`). */

/** Which run this is: the machine as it is, the three settings off, or off with the suite's addresses let through. */
export const RUN = process.env.CIS_RUN as 'control' | 'policy' | 'allowlist'

/**
 * A browser with a window and Chromium's own test camera and microphone.
 *
 * The share picker is answered by a flag that picks the screen. It is only an
 * answer: under the policy no picker is shown, so there is nothing to answer.
 * The flags that answer the camera and microphone questions are different. Both
 * `--auto-accept-camera-and-microphone-capture` and
 * `--use-fake-ui-for-media-stream` skip the policy as well (the second skips the
 * screen's too), so a run under the policy that used them would pass and prove
 * nothing. Only the control, where a person would be asked, gets the first.
 */
export function openCaptureBrowser(profile: string): Promise<BrowserContext> {
  return openBrowser(profile, {
    headless: false,
    args: [
      '--use-fake-device-for-media-stream',
      '--auto-select-desktop-capture-source=Entire screen',
      ...(RUN === 'control' ? ['--auto-accept-camera-and-microphone-capture'] : []),
    ],
  })
}

/** One line of what a run saw, for the job's log. */
export function report(what: string, seen: Record<string, unknown>): void {
  console.log(`CIS ${what}: ${JSON.stringify({ run: RUN, ...seen })}`)
}

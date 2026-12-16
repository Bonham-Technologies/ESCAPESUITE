import { test, expect } from './cspGuard'
import { waitForAppReady } from '../../utils/ready'
import { assertNetworkSilence, trackNetworkSilence } from '../../utils/networkSilence'

/**
 * "Try a sample project" in the offline single-file build (ESCSUITE-611).
 *
 * The sample is made in the page, so the press reaches nothing: not another
 * host (`assertNetworkSilence`), and not even the page's own origin — no
 * request of any kind is made between the press and the sample landing on the
 * timeline. The suite's `cspGuard` fails the test if the offline build's
 * Content-Security-Policy blocked anything the sample needed. What the sample
 * holds, and that one undo takes it off, is `tests/escapeartist/sample-project.spec.ts`.
 */

const ARTIST_URL = 'http://localhost:5185'

test('the sample project loads offline, under the offline policy, with no request at all', async ({ page, browserName }) => {
  const network = await trackNetworkSilence(page.context(), { origin: ARTIST_URL, allowHosts: [] })
  await page.goto(ARTIST_URL)
  await waitForAppReady(page, 'artist')

  const before = network.requests().length
  await page.getByRole('button', { name: 'Try a sample project' }).click()
  await expect(page.getByText(/^3 clips · 3 tracks$/)).toBeVisible({ timeout: 60_000 })
  await expect(page.getByRole('button', { name: /^Marker Sample marker at / })).toBeVisible()
  // Chromium encodes WebM, so here the sample is the video, not the still
  // fallback: the policy left the encoder and the muxer alone.
  if (browserName === 'chromium') await expect(page.getByText(/^Sample clip\.webm$/).first()).toBeVisible()

  const during = network.requests().slice(before).filter((url) => /^(https?|wss?):/.test(url))
  expect(during, 'requests made while the sample was being made').toEqual([])
  assertNetworkSilence(network)
})

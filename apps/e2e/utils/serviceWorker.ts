import { expect, type Page } from '@playwright/test'

/**
 * Waits until `scope`'s own worker (not the hub's, for an app) has activated
 * (ESCSUITE-469). Bounded: a worker that never registers fails the wait
 * after 60 s instead of hanging, as `navigator.serviceWorker.ready` would.
 * Shared by `tests/production/offline.spec.ts` and, since ESCSUITE-631,
 * `network-silence.spec.ts`, whose intranet verdict waits for the precache.
 */
export async function waitForWorker(page: Page, origin: string, scope: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (scopeUrl) => {
          const registration = await navigator.serviceWorker.getRegistration(scopeUrl)
          if (!registration || registration.scope !== scopeUrl) return null
          return registration.active?.state ?? null
        }, origin + scope),
      { timeout: 60_000, message: `the ${scope} service worker never activated` }
    )
    .toBe('activated')
}

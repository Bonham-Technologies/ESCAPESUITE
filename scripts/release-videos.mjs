/**
 * Where a /docs page's how-to video may come from (ESCSUITE-641): a WebM
 * asset on one of the project's own `docs-videos-v<N>` GitHub releases, never
 * a file in git. The page declares it in `docs/user/videos.json`
 * (`apps/plan/src/lib/docVideos.ts`), and the hosted Content-Security-Policy
 * admits exactly these two sources in `media-src`, and only in a build whose
 * pages carry such a video (`scripts/hosted-csp.mjs`):
 *
 * - the download path itself, which answers with a redirect;
 * - the host GitHub hands every release asset on to. A redirected request is
 *   matched by its new host alone, so this source has no path.
 *
 * Plain ESM with no dependencies, so the hub's renderer, the CSP and the
 * README's privacy check all read the same values.
 */

/** The download path of the project's release assets; the CSP source for the first request. */
export const RELEASE_VIDEO_DOWNLOAD = 'https://github.com/Bonham-Technologies/ESCAPESUITE/releases/download/'

/** The host GitHub redirects a release download to; the CSP source for the redirected request. */
export const RELEASE_VIDEO_ASSET_HOST = 'https://release-assets.githubusercontent.com'

/** The two `media-src` sources a page with a how-to video needs, and nothing wider. */
export const RELEASE_VIDEO_SOURCES = Object.freeze([RELEASE_VIDEO_DOWNLOAD, RELEASE_VIDEO_ASSET_HOST])

/**
 * A how-to video's address: a lower-case WebM file name on a `docs-videos-v<N>`
 * release, N from 1 (`v0` is left for the owner's throwaway test release).
 */
export const RELEASE_VIDEO_URL =
  /^https:\/\/github\.com\/Bonham-Technologies\/ESCAPESUITE\/releases\/download\/docs-videos-v[1-9][0-9]*\/[a-z0-9][a-z0-9-]*\.webm$/

/** The most one video may weigh: 8 MiB. */
export const MAX_RELEASE_VIDEO_BYTES = 8 * 1024 * 1024

/** Whether `url` is a how-to video's address on the project's releases. */
export function isReleaseVideoUrl(url) {
  return typeof url === 'string' && RELEASE_VIDEO_URL.test(url)
}

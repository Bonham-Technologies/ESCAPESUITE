import { analytics } from './analytics'
import { TOOL_PATHS } from './sitemap'

export type ToolId = 'craft' | 'artist'

export const GITHUB_URL = 'https://github.com/Bonham-Technologies/ESCAPESUITE'
// The "all downloads" escape hatch: GitHub's own listing of every release,
// which can land on a per-package release (`@escapesuite/shared@…`,
// `@escapesuite/plan@…`, the headless-artist kit) with no offline build
// attached at all — see CRAFT_OFFLINE_BUILD_URL / ARTIST_OFFLINE_BUILD_URL
// below for the links that actually guarantee one (ESCSUITE-195).
export const RELEASES_URL = `${GITHUB_URL}/releases/latest`

/**
 * Stable per-app download URLs. `standalone-release.yml` always (re-)marks
 * the umbrella `vX.Y.Z` release as GitHub's "latest" — and only that release,
 * never a per-package one — and uploads `ESCAPECRAFT-latest.html` /
 * `ESCAPEARTIST-latest.html` to it alongside the versioned names, so these
 * two URLs resolve to that release's own build no matter what else
 * `release.yml` published around it.
 */
export const CRAFT_OFFLINE_BUILD_URL = `${GITHUB_URL}/releases/latest/download/ESCAPECRAFT-latest.html`
export const ARTIST_OFFLINE_BUILD_URL = `${GITHUB_URL}/releases/latest/download/ESCAPEARTIST-latest.html`

/**
 * How to check a download against the release's `SHA256SUMS.txt` and its
 * build-provenance attestation, both published by `standalone-release.yml`
 * (ESCSUITE-401).
 */
export const VERIFY_DOWNLOAD_URL = `${GITHUB_URL}/blob/main/docs/VERIFY.md`

// The same paths `sitemap.xml` lists for the tools (ESCSUITE-457).
const PROD_URLS: Record<ToolId, string> = TOOL_PATHS
const DEV_URLS: Record<ToolId, string> = {
  craft: 'http://localhost:5174',
  artist: 'http://localhost:5175',
}

export function toolUrl(tool: ToolId): string {
  return import.meta.env.DEV ? DEV_URLS[tool] : PROD_URLS[tool]
}

/**
 * Reports a click on one of the hub's links to a tool, before the browser
 * follows it. The link itself does the opening (`href={toolUrl(tool)}`), so it
 * works before the page's script has run, or without it (ESCSUITE-678).
 */
export function trackToolLaunch(tool: ToolId): void {
  analytics.toolLaunched(tool)
}

/**
 * Reports a click on one of the download anchors before the browser follows
 * it: the hero's "all downloads" link (no `tool` — it names no single app)
 * and the open-source section's per-app "Download ESCAPECRAFT" /
 * "Download ESCAPEARTIST" links. Every one of these anchors navigates in a
 * new tab (`target="_blank"`), so there is no race between this call and the
 * navigation it precedes.
 */
export function trackOfflineDownload(tool?: ToolId): void {
  analytics.offlineBuildDownloaded(tool)
}

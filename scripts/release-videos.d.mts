/** Types for release-videos.mjs (ESCSUITE-641); see that file for the full explanation. */

export const RELEASE_VIDEO_DOWNLOAD: string
export const RELEASE_VIDEO_ASSET_HOST: string
export const RELEASE_VIDEO_SOURCES: readonly string[]
export const RELEASE_VIDEO_URL: RegExp
export const MAX_RELEASE_VIDEO_BYTES: number
export function isReleaseVideoUrl(url: unknown): url is string

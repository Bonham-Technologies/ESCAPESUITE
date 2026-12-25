import { DOC_VIDEOS_MANIFEST } from '../lib/docVideos'
import { loadUserDocs, type UserDocsSource } from '../lib/userDocs'
import videosManifest from '../../../../docs/user/videos.json?raw'

/**
 * The repo's `docs/user/`, read as raw text, for tests that need more of a doc
 * than its page shows (its file, its links): `virtual:user-docs` carries only
 * each page's title and HTML (ESCSUITE-673). Every path exists here, because
 * the plugin that serves the module has already checked them against the disk.
 */
const raw = import.meta.glob<string>('../../../../docs/user/*.md', { query: '?raw', import: 'default', eager: true })
const files = new Map(Object.entries(raw).map(([key, text]) => [key.replace('../../../../', ''), text]))
files.set(DOC_VIDEOS_MANIFEST, videosManifest)

export const repoDocsSource: UserDocsSource = {
  files: () => [...files.keys()].filter((file) => file.endsWith('.md')).sort(),
  read: (file) => files.get(file) ?? 'WEBVTT\n', // Only the captions of a how-to video are not in `files`.
  exists: () => true,
  absolute: (file) => file,
}

/** Every user doc, rendered as the hub publishes it. */
export const repoDocs = loadUserDocs(repoDocsSource)

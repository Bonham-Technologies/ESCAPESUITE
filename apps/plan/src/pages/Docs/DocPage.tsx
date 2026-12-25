import type { HubPath } from '../../lib/routeMeta'
import { useRouteSeo } from '../../lib/seo'
import type { UserDocContent } from '../../lib/userDocs'
import legal from '../Legal/Legal.module.css'
import styles from './DocPage.module.css'

/** The hub paths of the user docs (ESCSUITE-558). */
export type DocPath = Extract<HubPath, '/docs' | `/docs/${string}`>

/**
 * One page of the user docs (ESCSUITE-558): a file in `docs/user/`, rendered
 * at build time by `lib/userDocs.ts`, in the Legal pages' layout. The H1 is the
 * file's own `#` heading; the HTML is the rest of it, which the renderer has
 * already escaped (no raw HTML, no script URLs), so it goes in as it is.
 * This frame is in the landing bundle; the doc itself comes from the chunk
 * `routes.ts` loads (ESCSUITE-673).
 */
export default function DocPage({ path, doc }: { path: DocPath; doc: UserDocContent }) {
  useRouteSeo(path)

  return (
    <article className={legal.legal}>
      <header className={legal.header}>
        <h1 className={legal.title}>{doc.title}</h1>
      </header>
      <div className={`${legal.content} ${styles.doc}`} dangerouslySetInnerHTML={{ __html: doc.html }} />
    </article>
  )
}

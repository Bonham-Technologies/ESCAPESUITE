import docs from 'virtual:user-docs'
import type { HubPath } from '../../lib/routeMeta'
import { useRouteSeo } from '../../lib/seo'
import legal from '../Legal/Legal.module.css'
import styles from './DocPage.module.css'

/** The hub paths of the user docs (ESCSUITE-558). */
export type DocPath = Extract<HubPath, '/docs' | `/docs/${string}`>

/**
 * One page of the user docs (ESCSUITE-558): a file in `docs/user/`, rendered
 * at build time by `lib/userDocs.ts`, in the Legal pages' layout. The H1 is the
 * file's own `#` heading; the HTML is the rest of it, which the renderer has
 * already escaped (no raw HTML, no script URLs), so it goes in as it is.
 */
export default function DocPage({ path }: { path: DocPath }) {
  useRouteSeo(path)
  const doc = docs.find((d) => d.path === path)
  if (!doc) throw new Error(`No file in docs/user/ is published at ${path}`)

  return (
    <article className={legal.legal}>
      <header className={legal.header}>
        <h1 className={legal.title}>{doc.title}</h1>
      </header>
      <div className={`${legal.content} ${styles.doc}`} dangerouslySetInnerHTML={{ __html: doc.html }} />
    </article>
  )
}

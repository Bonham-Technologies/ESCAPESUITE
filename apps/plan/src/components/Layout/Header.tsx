import { Link } from 'react-router-dom'
import { ThemeToggle } from '@escapesuite/shared/theme'
import { markDataUri } from '@escapesuite/shared/brand/mark.js'
import markSvg from '@escapesuite/shared/brand/escapesuite-mark.svg?raw'
import { GITHUB_URL } from '../../lib/launch'
import styles from './Layout.module.css'

/**
 * The ESCAPE Suite mark (ESCSUITE-613), from its one source drawing, as the same
 * `data:` URL the favicon is: the same string on the server-rendered page and in
 * the browser, and no extra request.
 */
const MARK_SRC = markDataUri(markSvg)

export default function Header() {
  return (
    <header className={styles.header}>
      {/* The product lockup: the mark, name, parent. "by Bonham Technologies" sits beside
          the link, not in it, so the link's visible text stays "ESCAPE Suite" (ESCSUITE-334:
          WCAG 2.5.3 Label in Name). The mark is decoration: the link's name already says it. */}
      <div className={styles.lockup}>
        <Link to="/" className={styles.logo} aria-label="ESCAPE Suite Home">
          <img className={styles.mark} src={MARK_SRC} alt="" aria-hidden="true" width={24} height={24} />
          <span className={styles.logoText}>ESCAPE</span>{' '}
          <span className={styles.logoSuite}>Suite</span>
        </Link>
        <span className={styles.logoParent}>by Bonham Technologies</span>
      </div>

      <nav className={styles.nav} aria-label="Main navigation">
        <Link to="/docs">Docs</Link>
        <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
        <ThemeToggle />
      </nav>
    </header>
  )
}

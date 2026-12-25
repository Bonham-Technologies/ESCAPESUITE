import { Fragment, Suspense, use, useEffect, useRef, type MouseEvent } from 'react'
import { Outlet, Link, useLocation } from 'react-router-dom'
import Header from './Header'
import { CopyrightYear } from './CopyrightYear'
import { GITHUB_URL } from '../../lib/launch'
import { isStalled, leavingStalled, pageShown } from '../../lib/pages'
import { initTheme, cleanupTheme } from '@escapesuite/shared/theme'
import { themeStorage } from '../../utils/themeStorage'
import styles from './Layout.module.css'

// The other Bonham Technologies product sites, linked from the footer so visitors
// and search engines can find them (ESCSUITE-557). Utah Neat is kept apart from
// the Bonham Technologies brand and is never listed here.
const SIBLING_SITES = [
  { name: 'Unvarnish', href: 'https://unvarnish.tech/' },
  { name: 'Corelata', href: 'https://corelata.tech/' },
  { name: 'Coglossa', href: 'https://coglossa.tech/' },
  { name: 'bonham.tech', href: 'https://bonham.tech/' },
] as const

export default function Layout() {
  const mainRef = useRef<HTMLElement>(null)

  // Initialize theme on mount
  useEffect(() => {
    initTheme(themeStorage)
    return () => cleanupTheme()
  }, [])

  // ESCSUITE-673, `lib/pages.ts`: null unless this document's own page could not be loaded.
  const { pathname } = useLocation()
  const leaving = leavingStalled(pathname)
  if (leaving !== null) use(leaving)
  // Runs once a page is on screen, not while one is still loading.
  useEffect(() => pageShown(pathname), [pathname])

  // The skip link moves focus itself rather than leaving it to the browser's
  // own fragment navigation (ESCSUITE-214). Both reach `<main tabindex="-1">`,
  // but doing it here is the same in every browser and in jsdom, and it leaves
  // no `#main` history entry for Back to undo. `focus()` scrolls the landmark
  // into view the way the hash jump would have.
  //
  // No null guard, deliberately: `<main>` is rendered unconditionally by this
  // same component on every route, so the ref is always attached by the time a
  // click can reach the link — and plan's coverage floors leave no room for a
  // branch no test can take.
  const skipToMain = (event: MouseEvent<HTMLAnchorElement>) => {
    event.preventDefault()
    ;(mainRef.current as HTMLElement).focus()
  }

  return (
    <div className={styles.layout}>
      <a href="#main" className={styles.skipLink} onClick={skipToMain}>
        Skip to main content
      </a>
      <Header />
      <main id="main" ref={mainRef} tabIndex={-1} className={styles.main}>
        {/* A page's chunk may still be on its way (ESCSUITE-673). Navigations are transitions,
            so the page before stays on screen meanwhile and the empty fallback is not seen.
            The build renders this boundary too, so the hydrated markup matches. The key drops
            the markup React never hydrated when the visitor leaves a page it could not load. */}
        <Suspense key={isStalled(pathname) ? 'stalled' : 'page'} fallback={null}>
          <Outlet />
        </Suspense>
      </main>
      <footer className={styles.footer}>
        <div className={styles.footerLinks}>
          <Link to="/privacy">Privacy Policy</Link>
          <span className={styles.footerDivider}>|</span>
          <Link to="/terms">Terms of Service</Link>
          <span className={styles.footerDivider}>|</span>
          <Link to="/limitations">Known limitations</Link>
          <span className={styles.footerDivider}>|</span>
          <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">GitHub</a>
          <span className={styles.footerDivider}>|</span>
          <a href="https://github.com/sponsors/Bonham-Technologies" target="_blank" rel="noopener noreferrer">Support &amp; sponsorship</a>
        </div>
        {/* Named by its visible label, so screen readers don't hear it twice. */}
        <nav className={styles.footerLinks} aria-labelledby="footer-more-from">
          <span id="footer-more-from" className={styles.footerLabel}>More from Bonham Technologies:</span>
          {SIBLING_SITES.map(({ name, href }, index) => (
            <Fragment key={href}>
              {index > 0 && <span className={styles.footerDivider}>|</span>}
              <a href={href} target="_blank" rel="noopener noreferrer">{name}</a>
            </Fragment>
          ))}
        </nav>
        <p>&copy; <CopyrightYear /> <a href="https://bonham.tech/" target="_blank" rel="noopener noreferrer">Bonham Technologies, LLC</a> &middot; <a href="https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/LICENSE" target="_blank" rel="noopener noreferrer">Apache License 2.0</a></p>
      </footer>
    </div>
  )
}

import {
  toolUrl,
  trackToolLaunch,
  trackOfflineDownload,
  GITHUB_URL,
  RELEASES_URL,
  CRAFT_OFFLINE_BUILD_URL,
  ARTIST_OFFLINE_BUILD_URL,
  VERIFY_DOWNLOAD_URL,
} from '../lib/launch'
import { useRouteSeo } from '../lib/seo'
import styles from './Home.module.css'

export default function Home() {
  useRouteSeo('/')

  return (
    <div className={styles.home}>
      {/* Hero Section */}
      <section className={styles.hero}>
        <div className={styles.heroInner}>
          <div className={styles.heroContent}>
            <h1 className={styles.heroTitle}>
              How-to videos for networks<br />
              <span className={styles.mark}>the cloud can't reach.</span>
            </h1>
            <p className={styles.heroSubtitle}>
              ESCAPE Suite records and edits screencasts entirely in the browser — free and
              open source. Capture a walkthrough, trim the mistakes, redact anything sensitive,
              and share it with shift workers and remote sites — without a single byte
              leaving the building.
            </p>
            <div className={styles.heroCta}>
              <a
                href={toolUrl('craft')}
                className={`${styles.btnLink} ${styles.btnLinkPrimary}`}
                onClick={() => trackToolLaunch('craft')}
              >
                Start recording
              </a>
              <a href={toolUrl('artist')} className={styles.btnLink} onClick={() => trackToolLaunch('artist')}>
                Open the editor
              </a>
            </div>
            <p className={styles.heroLinks}>
              <a href={GITHUB_URL} target="_blank" rel="noopener noreferrer">View on GitHub</a>
              {' · '}
              {/* GitHub's bare "latest release" listing — kept as the secondary
                  escape hatch, since it can land on a per-package release with
                  no offline build attached. The per-app downloads below are
                  the primary CTA (ESCSUITE-195). */}
              <a href={RELEASES_URL} target="_blank" rel="noopener noreferrer" onClick={() => trackOfflineDownload()}>
                All downloads
              </a>
            </p>
          </div>
          {/* The frame motif: a recording frame with its picture-in-picture panel, and the
              timeline's panels under it. Decorative. */}
          <svg className={styles.frame} viewBox="0 0 400 300" aria-hidden="true" focusable="false">
            <path className={styles.frameCorner} d="M1 25V1h24M375 1h24v24M399 195v24h-24M25 219H1v-24" />
            <rect className={styles.framePanel} x="16.5" y="16.5" width="367" height="187" />
            <rect className={styles.frameAccent} x="32" y="32" width="8" height="8" />
            <rect className={styles.frameNote} x="48" y="33" width="56" height="6" />
            <rect className={styles.frameLine} x="32" y="64" width="200" height="6" />
            <rect className={styles.frameLine} x="32" y="84" width="168" height="6" />
            <rect className={styles.frameLine} x="32" y="104" width="216" height="6" />
            <rect className={styles.frameLine} x="32" y="124" width="136" height="6" />
            <rect className={styles.framePanel} x="280.5" y="124.5" width="87" height="63" />
            <rect className={styles.frameLine} x="292" y="136" width="64" height="40" />
            <rect className={styles.frameLine} x="0" y="244" width="124" height="16" />
            <rect className={styles.frameAccent} x="128" y="244" width="96" height="16" />
            <rect className={styles.frameLine} x="228" y="244" width="172" height="16" />
            <rect className={styles.frameNote} x="40" y="268" width="208" height="16" />
            <rect className={styles.frameLine} x="252" y="268" width="88" height="16" />
            <line className={styles.framePlayhead} x1="176.5" y1="236" x2="176.5" y2="292" />
          </svg>
        </div>
      </section>

      {/* Tools Section */}
      <section className={styles.tools}>
        <h2 className={styles.sectionTitle}>Capture it, clean it up, send it out</h2>
        <div className={styles.toolsGrid}>
          <div className={styles.toolCard}>
            <div className={styles.toolIcon}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <circle cx="12" cy="12" r="10" />
                <circle cx="12" cy="12" r="4" fill="currentColor" />
              </svg>
            </div>
            <h3>ESCAPECRAFT</h3>
            <p>
              One-shot a how-to: record your screen, webcam, and audio — picture-in-picture included.
              Built for tutorials, SOPs, and handoffs between shifts.
            </p>
            <ul className={styles.featureList}>
              <li>Screen &amp; webcam capture</li>
              <li>System &amp; microphone audio</li>
              <li>Picture-in-Picture mode</li>
              <li>Saves locally, instantly</li>
            </ul>
            <a href={toolUrl('craft')} className={styles.btnLink} onClick={() => trackToolLaunch('craft')}>
              Use ESCAPECRAFT
            </a>
          </div>

          <div className={styles.toolCard}>
            <div className={styles.toolIcon}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 20h9" />
                <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z" />
              </svg>
            </div>
            <h3>ESCAPEARTIST</h3>
            <p>
              Cut the fumbles, redact a password or PII, add a caption — then export. A real timeline
              editor, no cloud render farm required.
            </p>
            <ul className={styles.featureList}>
              <li>Multi-track timeline</li>
              <li>Redact with a solid box; blur for focus</li>
              <li>Remove silences, add captions</li>
              <li>MP4 &amp; WebM export</li>
            </ul>
            <a href={toolUrl('artist')} className={styles.btnLink} onClick={() => trackToolLaunch('artist')}>
              Use ESCAPEARTIST
            </a>
          </div>
        </div>
      </section>

      {/* Features Section */}
      <section className={styles.features}>
        <h2 className={styles.sectionTitle}>Why teams behind a firewall choose ESCAPE</h2>
        <div className={styles.featuresGrid}>
          <div className={styles.feature}>
            <div className={styles.featureIcon}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </div>
            <h3>Runs air-gapped</h3>
            <p>The offline build is 100% in-browser and fully offline. Drop the single HTML file onto your isolated network — no internet, ever.</p>
          </div>

          <div className={styles.feature}>
            <div className={styles.featureIcon}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
                <circle cx="9" cy="7" r="4" />
                <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
                <path d="M16 3.13a4 4 0 0 1 0 7.75" />
              </svg>
            </div>
            <h3>One copy, whole org</h3>
            <p>Host a single file internally; everyone on your network just opens it and works.</p>
          </div>

          <div className={styles.feature}>
            <div className={styles.featureIcon}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M9 12l2 2 4-4" />
                <path d="M21 12c0 4.97-4.03 9-9 9s-9-4.03-9-9 4.03-9 9-9c1.66 0 3.21.45 4.54 1.23" />
              </svg>
            </div>
            <h3>Nothing leaves the building</h3>
            <p>No uploads, no accounts, no telemetry in the offline build — your footage stays on the device.</p>
          </div>

          <div className={styles.feature}>
            <div className={styles.featureIcon}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
              </svg>
            </div>
            <h3>No installers</h3>
            <p>A single HTML file — no plugins, no admin rights, no deployment headaches.</p>
          </div>
        </div>
      </section>

      {/* Open Source Section */}
      <section className={styles.cta}>
        <h2>Free &amp; open source</h2>
        <p>
          ESCAPE Suite is open source under the Apache License 2.0. Use the hosted apps right here, self-host the
          static build, or grab the offline single-file build for air-gapped networks.
        </p>
        <div className={styles.heroCta}>
          <a
            className={styles.btnLink}
            href={GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            View on GitHub
          </a>
          <a
            className={styles.btnLink}
            href={CRAFT_OFFLINE_BUILD_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackOfflineDownload('craft')}
          >
            Download ESCAPECRAFT
          </a>
          <a
            className={styles.btnLink}
            href={ARTIST_OFFLINE_BUILD_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => trackOfflineDownload('artist')}
          >
            Download ESCAPEARTIST
          </a>
        </div>
        <p className={styles.verifyNote}>
          Every release lists each file&apos;s SHA-256 checksum and carries a GitHub build-provenance
          attestation, so you can check a download before it goes onto your network:{' '}
          <a href={VERIFY_DOWNLOAD_URL} target="_blank" rel="noopener noreferrer">
            verify your download
          </a>
          . These buttons always fetch the newest build, which changes with every release, so
          check it against the checksums on that same release.
        </p>
      </section>
    </div>
  )
}

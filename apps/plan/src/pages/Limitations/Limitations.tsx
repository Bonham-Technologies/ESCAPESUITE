import { Fragment } from 'react'
import { Link } from 'react-router-dom'
import { useRouteSeo } from '../../lib/seo'
import legal from '../Legal/Legal.module.css'
import styles from './Limitations.module.css'
import { LIMITATIONS, NETWORK_SILENCE_SPEC_URL, THREAT_MODEL_URL, type LimitationSource } from './limitationsData'

function SourceRef({ source }: { source: LimitationSource }) {
  if (source.href === undefined) return <span>{source.label}</span>
  if (source.href.startsWith('/')) return <Link to={source.href}>{source.label}</Link>
  return (
    <a href={source.href} target="_blank" rel="noopener noreferrer">
      {source.label}
    </a>
  )
}

export default function Limitations() {
  useRouteSeo('/limitations')

  return (
    <div className={legal.legal}>
      <header className={legal.header}>
        <h1 className={legal.title}>Known limitations, and how to check your recordings stay on your device</h1>
      </header>

      <div className={`${legal.content} ${styles.content}`}>
        <div className={legal.highlight}>
          <p>
            ESCAPE Suite records, edits and exports entirely in your browser. Here is what it cannot
            do yet, and what the hosted site does send. Each point names the document, source file or
            ticket it comes from.
          </p>
          <p>
            The{' '}
            <a href={THREAT_MODEL_URL} target="_blank" rel="noopener noreferrer">
              threat model
            </a>{' '}
            goes further: for each privacy claim it names what enforces it, the test that checks it,
            and the risks it does not protect you from.
          </p>
        </div>

        <section aria-labelledby="known-limitations">
          <h2 id="known-limitations">Known limitations</h2>
          {LIMITATIONS.map((limitation) => (
            <section key={limitation.id} id={limitation.id} aria-labelledby={`${limitation.id}-title`}>
              <h3 id={`${limitation.id}-title`}>{limitation.title}</h3>
              {limitation.body.map((paragraph) => (
                <p key={paragraph}>{paragraph}</p>
              ))}
              <p className={styles.sources}>
                {limitation.sources.length === 1 ? 'Source: ' : 'Sources: '}
                {limitation.sources.map((source, index) => (
                  <Fragment key={source.label}>
                    {index > 0 && ', '}
                    <SourceRef source={source} />
                  </Fragment>
                ))}
              </p>
            </section>
          ))}
        </section>

        <section aria-labelledby="check-it-yourself">
          <h2 id="check-it-yourself">Check it yourself</h2>
          <p>You don’t have to take our word for it.</p>

          <h3>In your browser</h3>
          <ol>
            <li>Open your browser’s developer tools (F12, or Cmd+Option+I on a Mac).</li>
            <li>Go to the Network panel and turn on “Preserve log”.</li>
            <li>
              Record, edit and export as you normally would. “Open in Editor” opens a new window, so
              open the developer tools there too.
            </li>
          </ol>
          <p>
            On escapesuite.tech, every request should go to escapesuite.tech itself: the apps’ own
            files, and the analytics page views and events under /_vercel/insights/. The offline build
            should make no requests at all. If you see anything else, please report it on GitHub.
          </p>

          <h3>From the response headers</h3>
          <p>
            On escapesuite.tech, ESCAPECRAFT and ESCAPEARTIST are sent with a{' '}
            <code>Connection-Allowlist: (response-origin)</code> header. It tells the browser to refuse
            every connection the page tries to open to any site but escapesuite.tech itself, including
            ones the Content-Security-Policy does not cover, such as links, WebRTC and DNS prefetching.
            To see it:
          </p>
          <p>
            <code>curl -sI https://escapesuite.tech/craft/ | grep -i connection-allowlist</code>
          </p>
          <p>
            Chrome, Edge and other Chromium browsers (version 152 and later) enforce it. Firefox and
            Safari ignore it; the Content-Security-Policy still applies there.
          </p>

          <h3>From the source code</h3>
          <p>
            Clone the repository. <code>pnpm build:standalone</code> then{' '}
            <code>pnpm test:e2e:standalone</code> records and exports in the offline files and fails
            if they make any request at all.
          </p>
          <p>
            For the hosted build, <code>pnpm build:deploy</code> then{' '}
            <code>pnpm test:e2e:production</code> runs{' '}
            <a href={NETWORK_SILENCE_SPEC_URL} target="_blank" rel="noopener noreferrer">
              network-silence.spec.ts
            </a>
            . It records in ESCAPECRAFT, edits and exports in ESCAPEARTIST, and fails if any request
            goes anywhere but the site’s own address or one other host, that of Vercel’s analytics
            debug script, which the site’s policy refuses. Both suites run on every pull request.
            The one other address the hosted site uses is the project’s GitHub releases, for a
            how-to video on a docs page, and only when you press play.
          </p>
        </section>
      </div>
    </div>
  )
}

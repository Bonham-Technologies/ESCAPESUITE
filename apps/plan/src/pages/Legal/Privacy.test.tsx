import { render, screen, within } from '@testing-library/react'
import { RELEASE_VIDEO_SOURCES } from '../../../../../scripts/release-videos.mjs'
import Privacy from './Privacy'

describe('Privacy', () => {
  it('renders the Privacy Policy heading', () => {
    render(<Privacy />)
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
  })

  it('sets the document title and canonical link via useSeo', () => {
    render(<Privacy />)
    expect(document.title).toBe('Privacy Policy — ESCAPE Suite')
    const canonical = document.head.querySelector('link[rel="canonical"]')
    expect(canonical).toHaveAttribute('href', 'https://escapesuite.tech/privacy')
  })
})

// ESCSUITE-651: a how-to video in /docs is a GitHub release asset, so pressing
// play tells GitHub the reader's address. The owner approved this wording.
describe('Privacy §5 third-party services (ESCSUITE-651)', () => {
  const VIDEO_PARAGRAPH =
    'If you press play on a how-to video in our documentation, your browser loads that video from GitHub. ' +
    "GitHub receives your IP address and browser details with that request, and GitHub's Privacy Statement " +
    'applies to it. Nothing loads from GitHub until you press play.'

  const paragraphs = () =>
    [...document.querySelectorAll('p')].map((p) => (p.textContent ?? '').replace(/\s+/g, ' ').trim())

  it('keeps the GitHub paragraph for as long as the site can load a video from GitHub', () => {
    render(<Privacy />)
    // The addresses a /docs video may load from (ESCSUITE-641): `videos.json`
    // refuses any other, and the page policy admits no other.
    expect(RELEASE_VIDEO_SOURCES.some((source) => /github/.test(source))).toBe(true)
    expect(paragraphs()).toContain(VIDEO_PARAGRAPH)
  })

  it('puts it right under the table of services, whose line says one service runs the site', () => {
    render(<Privacy />)
    const table = screen.getByRole('table')
    expect(table.previousElementSibling).toHaveTextContent(/^One third-party service runs this site:$/)
    expect(table.nextElementSibling).toHaveTextContent(VIDEO_PARAGRAPH)
    expect(document.body.textContent).not.toMatch(/We use one third-party service/)
  })

  it("links GitHub's own Privacy Statement", () => {
    render(<Privacy />)
    const paragraph = screen.getByRole('table').nextElementSibling as HTMLElement
    expect(within(paragraph).getByRole('link', { name: "GitHub's Privacy Statement" })).toHaveAttribute(
      'href',
      'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement'
    )
  })
})

describe('Privacy §2.1 usage analytics (ESCSUITE-407)', () => {
  function section21(): string {
    render(<Privacy />)
    const heading = screen.getByRole('heading', { level: 3, name: /2\.1 Usage Analytics/ })
    let text = ''
    for (let el = heading.nextElementSibling; el && el.tagName !== 'H3'; el = el.nextElementSibling) {
      text += ` ${el.textContent ?? ''}`
    }
    return text.replace(/\s+/g, ' ')
  }

  it('lists what Vercel Web Analytics records', () => {
    const text = section21()
    expect(text).toMatch(/path of the page you are on/)
    expect(text).toMatch(/never the part of the address after a \? or #/)
    expect(text).toMatch(/address of the site that sent you or shows the app inside its own page/)
    expect(text).toMatch(/browser, operating system and device type/)
    expect(text).toMatch(/approximate location, down to the city/)
  })

  it('says how the IP address is used instead of claiming it is not tracked', () => {
    const text = section21()
    expect(text).not.toMatch(/We do not track your IP address/)
    expect(text).toMatch(/Vercel works out .* from your IP address/)
    expect(text).toMatch(/says it does not store the IP address/)
  })

  it('keeps the no-cookies and no-identity statements', () => {
    const text = section21()
    expect(text).toMatch(/does not use cookies/)
    expect(text).toMatch(/not tied to any account or identity/)
  })

  it('no longer says location is never tracked', () => {
    render(<Privacy />)
    expect(document.body.textContent).not.toMatch(/We don't track your geographic location/)
  })

  it('bumps the last-updated date', () => {
    render(<Privacy />)
    expect(screen.getByText(/^Last updated:/)).toHaveTextContent('Last updated: December 22, 2026')
  })

  // ESCSUITE-598: since ESCSUITE-467 each offline file carries a CSP that
  // admits no network scheme (scripts/offline-csp.mjs), so a video address on
  // a server is refused. The policy must not say the build fetches one, and it
  // names what a page policy does not cover, as the Limitations page does.
  it('says the offline build refuses every server address, a video address included', () => {
    render(<Privacy />)
    const text = document.body.textContent ?? ''
    expect(text).not.toMatch(/no network requests at all/)
    expect(text).not.toMatch(/fetches a video only when you give/)
    expect(
      screen.getByText(/makes no network requests of its own, and a security policy built into each file/, {
        selector: 'p',
      })
    ).toHaveTextContent(/refuse any request the page tries to make to a server, including a video address/)
    expect(
      screen.getByText(/^The build makes no network requests of its own\. Each file carries a Content-Security-Policy/, {
        selector: 'li',
      })
    ).toHaveTextContent(/works there only when the address carries the video itself; an address on a server is refused/)
  })

  it('gives telemetry its own bullet in the offline section', () => {
    render(<Privacy />)
    expect(screen.getByText('No telemetry of any kind', { selector: 'li' })).toBeInTheDocument()
  })

  it('names what the offline policy does not cover and links the Known limitations entry', () => {
    render(<Privacy />)
    const note = screen.getByText(/^That policy governs the page, not your browser\./, { selector: 'p' })
    expect(note).toHaveTextContent(/a link you click/)
    expect(note).toHaveTextContent(/speech or translation model/)
    expect(note).toHaveTextContent(/browser extensions/)
    expect(note).toHaveTextContent(/disconnect the computer/)
    expect(screen.getByRole('link', { name: 'Known limitations' })).toHaveAttribute(
      'href',
      '/limitations#offline-lockdown'
    )
  })

  // ESCSUITE-452: nothing backs a fixed 90 days; Vercel's reporting window
  // depends on the plan.
  it('states analytics retention as the Vercel plan window, not a fixed day count', () => {
    render(<Privacy />)
    const item = screen.getByText(/^Analytics data:/, { selector: 'strong' }).closest('li')
    expect(item).toHaveTextContent('Analytics data: Kept by Vercel for the reporting window of our plan')
    expect(item?.textContent).not.toMatch(/\d+ days/)
  })
})

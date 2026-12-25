import { render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import Limitations from './Limitations'
import { LIMITATIONS, NETWORK_SILENCE_SPEC_URL, THREAT_MODEL_URL } from './limitationsData'

function renderPage() {
  return render(
    <MemoryRouter>
      <Limitations />
    </MemoryRouter>
  )
}

describe('Limitations', () => {
  it('renders the page heading', () => {
    renderPage()
    expect(
      screen.getByRole('heading', { level: 1, name: 'Known limitations, and how to check your recordings stay on your device' })
    ).toBeInTheDocument()
  })

  it('sets the document title and canonical link via useSeo', () => {
    renderPage()
    expect(document.title).toBe('Known limitations — ESCAPE Suite')
    const canonical = document.head.querySelector('link[rel="canonical"]')
    expect(canonical).toHaveAttribute('href', 'https://escapesuite.tech/limitations')
  })

  it('renders every limitation as its own section, with its sources', () => {
    renderPage()
    for (const limitation of LIMITATIONS) {
      const section = document.getElementById(limitation.id)
      expect(section, limitation.id).not.toBeNull()
      const inSection = within(section as HTMLElement)
      expect(inSection.getByRole('heading', { level: 3, name: limitation.title })).toBeInTheDocument()
      expect(inSection.getByText(/^Source/)).toBeInTheDocument()
      for (const source of limitation.sources) {
        if (source.href === undefined) {
          expect(inSection.getByText(source.label, { exact: false })).toBeInTheDocument()
        } else {
          expect(inSection.getByRole('link', { name: source.label })).toHaveAttribute('href', source.href)
        }
      }
    }
  })

  it('opens repository sources in a new tab, and keeps site links in the app', () => {
    renderPage()
    const repoLink = screen.getAllByRole('link', { name: 'docs/reference/key-constraints.md' })[0]
    expect(repoLink).toHaveAttribute('target', '_blank')
    expect(repoLink).toHaveAttribute('rel', 'noopener noreferrer')

    const privacy = within(document.getElementById('hosted-analytics') as HTMLElement).getByRole('link', {
      name: 'Privacy Policy',
    })
    expect(privacy).toHaveAttribute('href', '/privacy')
    expect(privacy).not.toHaveAttribute('target')
  })

  it('gives a "Check it yourself" recipe that links to the network-silence spec', () => {
    renderPage()
    const heading = screen.getByRole('heading', { level: 2, name: 'Check it yourself' })
    const section = heading.closest('section') as HTMLElement
    const inSection = within(section)

    expect(inSection.getByText(/Network panel/)).toBeInTheDocument()
    expect(inSection.getByText('pnpm test:e2e:standalone')).toBeInTheDocument()
    expect(inSection.getByText('pnpm test:e2e:production')).toBeInTheDocument()
    expect(inSection.getByRole('link', { name: 'network-silence.spec.ts' })).toHaveAttribute(
      'href',
      NETWORK_SILENCE_SPEC_URL
    )
  })

  // ESCSUITE-614: the offline build's policy admits no network source
  // (scripts/offline-csp.mjs), so a video address on a server is refused before
  // any request is made (apps/e2e/tests/standalone/offline-csp.spec.ts). The
  // recipe names no exception to "no requests at all".
  it('says the offline build makes no requests at all, with no video-address exception', () => {
    renderPage()
    const section = screen.getByRole('heading', { level: 2, name: 'Check it yourself' }).closest('section') as HTMLElement
    expect(within(section).getByText(/The offline build\s+should make no requests at all\./)).toBeInTheDocument()
    expect(section).not.toHaveTextContent(/unless you gave ESCAPEARTIST a video address/)
  })

  // ESCSUITE-513: the threat model maps each claim on this page to the control
  // and the test behind it, so the page links to it.
  it('links to the threat model on GitHub', () => {
    renderPage()
    const link = screen.getByRole('link', { name: 'threat model' })
    expect(link).toHaveAttribute('href', THREAT_MODEL_URL)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(THREAT_MODEL_URL).toBe('https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/docs/THREAT-MODEL.md')
  })

  it('names the Connection-Allowlist header with a curl -I line, and says which browsers ignore it (ESCSUITE-512)', () => {
    renderPage()
    const section = screen.getByRole('heading', { level: 2, name: 'Check it yourself' }).closest('section') as HTMLElement
    const inSection = within(section)

    expect(inSection.getByRole('heading', { level: 3, name: 'From the response headers' })).toBeInTheDocument()
    expect(inSection.getByText('Connection-Allowlist: (response-origin)')).toBeInTheDocument()
    expect(
      inSection.getByText('curl -sI https://escapesuite.tech/craft/ | grep -i connection-allowlist')
    ).toBeInTheDocument()
    expect(inSection.getByText(/Firefox and\s+Safari ignore it/)).toBeInTheDocument()
  })
})

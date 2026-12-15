import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Routes, Route } from 'react-router-dom'
import Layout from './Layout'
import Header from './Header'
import indexHtml from '../../../index.html?raw'

// Mock shared theme
vi.mock('@escapesuite/shared/theme', () => ({
  ThemeToggle: () => <button data-testid="theme-toggle">Theme</button>,
  initTheme: vi.fn(),
  cleanupTheme: vi.fn(),
}))

// Mock themeStorage
vi.mock('../../utils/themeStorage', () => ({
  themeStorage: {
    load: vi.fn(),
    save: vi.fn(),
  },
}))

describe('Header', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const renderHeader = () => {
    return render(
      <MemoryRouter>
        <Header />
      </MemoryRouter>
    )
  }

  it('renders without crashing', () => {
    renderHeader()
    expect(document.body).toBeDefined()
  })

  it('displays logo', () => {
    renderHeader()
    expect(screen.getByText('ESCAPE')).toBeInTheDocument()
    expect(screen.getByText('Suite')).toBeInTheDocument()
  })

  it('shows navigation links', () => {
    renderHeader()
    expect(screen.getByText('GitHub')).toBeInTheDocument()
  })

  it('includes theme toggle', () => {
    renderHeader()
    expect(screen.getByTestId('theme-toggle')).toBeInTheDocument()
  })

  it('has link to homepage', () => {
    renderHeader()
    // Logo link has aria-label "ESCAPE Suite Home"
    const logoLink = screen.getByRole('link', { name: /ESCAPE Suite Home/i })
    expect(logoLink).toHaveAttribute('href', '/')
  })

  // WCAG 2.5.3 Label in Name (ESCSUITE-334): the visible text must read "ESCAPE Suite", with a
  // real space, so the accessible name "ESCAPE Suite Home" contains it word for word. Two adjacent
  // spans with no text node between them read "ESCAPESuite", which axe 4.14 flags.
  it('logo link name contains its visible text', () => {
    renderHeader()
    const logoLink = screen.getByRole('link', { name: /ESCAPE Suite Home/i })
    const visible = (logoLink.textContent ?? '').replace(/\s+/g, ' ').trim()
    expect(visible).toBe('ESCAPE Suite')
    expect(logoLink.getAttribute('aria-label')).toContain(visible)
  })

  // ESCSUITE-613: the lockup shows the ESCAPE Suite mark (the same drawing as the favicon) in
  // place of the accent square, hidden from assistive tech, inside the home link and before its
  // text, which stays exactly "ESCAPE Suite".
  it('shows the ESCAPE Suite mark beside the name, hidden from assistive tech', () => {
    renderHeader()
    const logoLink = screen.getByRole('link', { name: /ESCAPE Suite Home/i })
    const mark = logoLink.querySelector('img')
    expect(mark).not.toBeNull()
    expect(mark).toHaveAttribute('aria-hidden', 'true')
    expect(mark).toHaveAttribute('alt', '')
    expect(mark).toHaveAttribute('width', '24')
    expect(mark).toHaveAttribute('height', '24')
    expect(logoLink.firstElementChild).toBe(mark)
    // The favicon the generator wrote into index.html (scripts/brand-icons.test.mjs checks it is
    // the source drawing): the header shows that same data: URL.
    const favicon = /<link rel="icon" type="image\/svg\+xml" href="([^"]+)"/.exec(indexHtml)?.[1]
    expect(favicon).toMatch(/^data:image\/svg\+xml,/)
    expect(mark).toHaveAttribute('src', favicon)
    expect((logoLink.textContent ?? '').replace(/\s+/g, ' ').trim()).toBe('ESCAPE Suite')
  })

  // ESCSUITE-558: the docs, before GitHub in the header's navigation.
  it('links to the docs before GitHub', () => {
    renderHeader()
    const nav = screen.getByRole('navigation', { name: 'Main navigation' })
    const links = within(nav).getAllByRole('link')
    expect(links.map((link) => link.textContent)).toEqual(['Docs', 'GitHub'])
    expect(links[0]).toHaveAttribute('href', '/docs')
  })

  it('has link to GitHub', () => {
    renderHeader()
    const githubLink = screen.getByRole('link', { name: /GitHub/i })
    expect(githubLink).toHaveAttribute('href', 'https://github.com/Bonham-Technologies/ESCAPESUITE')
  })

  it('has no account or billing controls', () => {
    renderHeader()
    expect(screen.queryByText(/sign in/i)).not.toBeInTheDocument()
    expect(screen.queryByText(/pricing/i)).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /sign in/i })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: /pricing/i })).not.toBeInTheDocument()
  })
})

describe('Layout', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  const renderLayout = () => {
    return render(
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<div>Home Content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )
  }

  it('renders without crashing', () => {
    renderLayout()
    expect(document.body).toBeDefined()
  })

  it('renders header', () => {
    renderLayout()
    expect(screen.getByText('ESCAPE')).toBeInTheDocument()
  })

  it('renders outlet content', () => {
    renderLayout()
    expect(screen.getByText('Home Content')).toBeInTheDocument()
  })

  it('renders footer', () => {
    const { container } = renderLayout()
    const inFooter = within(container.querySelector('footer') as HTMLElement)
    // By role and exact name: the "More from Bonham Technologies" row (ESCSUITE-557)
    // also says "Bonham Technologies".
    expect(inFooter.getByRole('link', { name: 'Bonham Technologies, LLC' })).toBeInTheDocument()
  })

  // ESCSUITE-557: the footer links the other Bonham Technologies products, so visitors
  // (and search engines) can find them. Utah Neat is kept apart from the brand.
  it('links the other Bonham Technologies products from the footer, and not Utah Neat', () => {
    const { container } = renderLayout()
    const footer = container.querySelector('footer') as HTMLElement
    const row = within(footer).getByRole('navigation', { name: 'More from Bonham Technologies:' })
    const inRow = within(row)

    expect(inRow.getByText('More from Bonham Technologies:')).toBeInTheDocument()
    const links = inRow.getAllByRole('link')
    expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
      ['Unvarnish', 'https://unvarnish.tech/'],
      ['Corelata', 'https://corelata.tech/'],
      ['Coglossa', 'https://coglossa.tech/'],
      ['bonham.tech', 'https://bonham.tech/'],
    ])
    for (const link of links) {
      expect(link).toHaveAttribute('target', '_blank')
      expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    }

    // Every footer link has its own name, so the copyright line's company link
    // and the row's bonham.tech link aren't announced alike.
    const names = within(footer).getAllByRole('link').map((link) => link.textContent)
    expect(new Set(names).size).toBe(names.length)

    expect(footer.innerHTML.toLowerCase()).not.toMatch(/utah ?neat/)
  })

  // The product lockup names the parent beside the home link, not inside it: the link's
  // visible text has to stay "ESCAPE Suite" (ESCSUITE-334, WCAG 2.5.3 Label in Name).
  it('names the parent company in the header, outside the home link', () => {
    const { container } = renderLayout()
    const inHeader = within(container.querySelector('header') as HTMLElement)
    const parent = inHeader.getByText('by Bonham Technologies')
    const home = inHeader.getByRole('link', { name: 'ESCAPE Suite Home' })
    expect(home).not.toContainElement(parent)
    expect(home).toHaveTextContent(/^ESCAPE Suite$/)
  })

  it('links to the legal pages, the known limitations and the GitHub repository from the footer', () => {
    const { container } = renderLayout()
    const footer = container.querySelector('footer')
    expect(footer).not.toBeNull()
    const inFooter = within(footer as HTMLElement)

    expect(inFooter.getByRole('link', { name: /privacy policy/i })).toHaveAttribute(
      'href',
      '/privacy'
    )
    expect(inFooter.getByRole('link', { name: /terms of service/i })).toHaveAttribute(
      'href',
      '/terms'
    )
    expect(inFooter.getByRole('link', { name: /known limitations/i })).toHaveAttribute(
      'href',
      '/limitations'
    )

    // The header renders its own GitHub link, so scope this to the footer.
    const repoLink = inFooter.getByRole('link', { name: 'GitHub' })
    expect(repoLink).toHaveAttribute('href', 'https://github.com/Bonham-Technologies/ESCAPESUITE')
    expect(repoLink).toHaveAttribute('target', '_blank')
    expect(repoLink).toHaveAttribute('rel', 'noopener noreferrer')
  })

  // ESCSUITE-460, ESCSUITE-551: the footer points teams to GitHub Sponsors, and links Bonham Technologies at
  // https://bonham.tech/ directly rather than through the www redirect.
  it('links to GitHub Sponsors and to Bonham Technologies without the www redirect', () => {
    const { container } = renderLayout()
    const inFooter = within(container.querySelector('footer') as HTMLElement)

    const supportLink = inFooter.getByRole('link', { name: 'Support & sponsorship' })
    expect(supportLink).toHaveAttribute('href', 'https://github.com/sponsors/Bonham-Technologies')
    expect(supportLink).toHaveAttribute('target', '_blank')
    expect(supportLink).toHaveAttribute('rel', 'noopener noreferrer')

    const companyLink = inFooter.getByRole('link', { name: 'Bonham Technologies, LLC' })
    expect(companyLink).toHaveAttribute('href', 'https://bonham.tech/')

    const hrefs = Array.from(container.querySelectorAll('a[href]'), (a) => a.getAttribute('href'))
    expect(hrefs.some((href) => href?.includes('www.bonham.tech'))).toBe(false)
  })

  it('puts the skip link first in the tab order', async () => {
    renderLayout()

    // Nothing is focused yet, so the first Tab lands on the first tabbable
    // element in the document — which must be the skip link, ahead of the
    // header's logo, GitHub link and theme toggle.
    await userEvent.tab()

    expect(screen.getByRole('link', { name: 'Skip to main content' })).toHaveFocus()
  })

  it('moves focus into the main landmark when the skip link is activated', async () => {
    const { container } = renderLayout()
    const main = container.querySelector('main')
    const skipLink = screen.getByRole('link', { name: 'Skip to main content' })

    expect(skipLink).toHaveAttribute('href', '#main')
    expect(main).toHaveAttribute('id', 'main')
    // `<main>` is not naturally focusable — without tabindex="-1" the jump
    // would scroll and leave focus where it was.
    expect(main).toHaveAttribute('tabindex', '-1')

    await userEvent.click(skipLink)

    expect(main).toHaveFocus()
  })

  it('renders the skip link on every route', () => {
    render(
      <MemoryRouter initialEntries={['/privacy']}>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<div>Home Content</div>} />
            <Route path="/privacy" element={<div>Privacy Content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )

    expect(screen.getByText('Privacy Content')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Skip to main content' })).toBeInTheDocument()
  })

  it('displays current year in footer', () => {
    renderLayout()
    const currentYear = new Date().getFullYear().toString()
    expect(screen.getByText(new RegExp(currentYear))).toBeInTheDocument()
  })
})

describe('Layout - theme initialization', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('initializes theme on mount', async () => {
    const { initTheme } = await import('@escapesuite/shared/theme')

    render(
      <MemoryRouter>
        <Routes>
          <Route element={<Layout />}>
            <Route path="/" element={<div>Content</div>} />
          </Route>
        </Routes>
      </MemoryRouter>
    )

    expect(initTheme).toHaveBeenCalled()
  })
})

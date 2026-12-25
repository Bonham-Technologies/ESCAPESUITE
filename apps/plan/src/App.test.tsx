import { act, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { vi } from 'vitest'
import App from './App'
import { loadedPage } from './lib/pages'
import { hubPageAt } from './lib/prerender'

// Layout initializes the shared theme system on mount; mock it as a
// collaborator so App's route table can be tested without pulling in
// IndexedDB / matchMedia side effects.
vi.mock('@escapesuite/shared/theme', () => ({
  ThemeToggle: () => <button data-testid="theme-toggle">Theme</button>,
  initTheme: vi.fn(),
  cleanupTheme: vi.fn(),
}))

vi.mock('./utils/themeStorage', () => ({
  themeStorage: {
    load: vi.fn(),
    save: vi.fn(),
  },
}))

/** Renders the hub at `initialPath`, and waits for that page's own chunk (ESCSUITE-673). */
async function renderApp(initialPath: string) {
  await act(async () => {
    render(
      <MemoryRouter initialEntries={[initialPath]}>
        <App />
      </MemoryRouter>
    )
  })
  const path = hubPageAt(initialPath)
  if (path === null || path === '/') return
  // React has to be done rendering before the chunk is asked for, so this is an act of its own.
  await act(async () => {
    await vi.waitFor(() => expect(loadedPage(path)).toBeDefined(), { timeout: 10_000 })
  })
}

describe('App routes', () => {
  it('renders Home at "/"', async () => {
    await renderApp('/')
    expect(screen.getByRole('button', { name: /start recording/i })).toBeInTheDocument()
  })

  it('renders Privacy at "/privacy"', async () => {
    await renderApp('/privacy')
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
  })

  it('renders Terms at "/terms"', async () => {
    await renderApp('/terms')
    expect(screen.getByRole('heading', { level: 1, name: 'Terms of Service' })).toBeInTheDocument()
  })

  it('renders Known limitations at "/limitations"', async () => {
    await renderApp('/limitations')
    expect(
      screen.getByRole('heading', { level: 1, name: /known limitations/i })
    ).toBeInTheDocument()
  })

  // ESCSUITE-455: an unmatched path used to redirect to "/", so the hub answered
  // every made-up URL with its home page. It now shows a not-found page, the same
  // content the hosted site's 404.html renders, inside the shared Layout.
  it('renders the not-found page for an unmatched path, not the home page', async () => {
    await renderApp('/does-not-exist')
    expect(screen.getByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /start recording/i })).not.toBeInTheDocument()
    expect(screen.getByText('ESCAPE')).toBeInTheDocument()
  })

  // The hosted site serves the hub's own document as a file at /index.html (200),
  // so a not-found page there would be a soft 404 at a real URL. It goes home,
  // as every unmatched path did before ESCSUITE-455.
  it('sends /index.html to the home page, not the not-found page', async () => {
    await renderApp('/index.html')
    expect(screen.getByRole('button', { name: /start recording/i })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Page not found' })).not.toBeInTheDocument()
  })

  // ESCSUITE-458: each page's own copy of the hub's document is a real file too.
  it('sends /privacy/index.html to the Privacy page, not the not-found page', async () => {
    await renderApp('/privacy/index.html')
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy Policy' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Page not found' })).not.toBeInTheDocument()
  })

  // ESCSUITE-673: one chunk per page, so a doc's is as much its own as a legal page's.
  it('renders a user doc at its path under "/docs"', async () => {
    await renderApp('/docs/captions')
    expect(screen.getByRole('heading', { level: 1, name: 'Captions' })).toBeInTheDocument()
  })

  it('renders every route inside the shared Layout (header present)', async () => {
    await renderApp('/privacy')
    expect(screen.getByText('ESCAPE')).toBeInTheDocument()
  })
})

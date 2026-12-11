import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import DocPage, { type DocPath } from './DocPage'
import { ROUTE_META, SITE_URL } from '../../lib/routeMeta'

/**
 * ESCSUITE-558: each file in `docs/user/` is a hub page, its H1 the file's
 * `#` heading and its body the rest of the file, rendered at build time.
 */
describe('DocPage', () => {
  it('shows the doc’s title as the one H1 and its body below it', () => {
    const { container } = render(<DocPage path="/docs/offline" />)
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1)
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Air-gapped deployment')
    expect(screen.getByRole('heading', { level: 2, name: 'The shared file:// origin' })).toHaveAttribute(
      'id',
      'the-shared-file-origin'
    )
    expect(container.querySelector('table')).not.toBeNull()
  })

  it('links to the other docs on the hub and to repo files on GitHub', () => {
    render(<DocPage path="/docs" />)
    expect(screen.getByRole('link', { name: 'Getting started' })).toHaveAttribute('href', '/docs/getting-started')
    expect(screen.getByRole('link', { name: 'Verify your download' })).toHaveAttribute(
      'href',
      'https://github.com/Bonham-Technologies/ESCAPESUITE/blob/main/docs/VERIFY.md'
    )
  })

  it('sets the page’s own title, description and canonical', () => {
    render(<DocPage path="/docs/getting-started" />)
    expect(document.title).toBe(ROUTE_META['/docs/getting-started'].title)
    expect(document.head.querySelector('link[rel="canonical"]')).toHaveAttribute(
      'href',
      `${SITE_URL}/docs/getting-started`
    )
  })

  it('fails loudly for a path no file in docs/user/ is published at', () => {
    expect(() => render(<DocPage path={'/docs/nothing' as DocPath} />)).toThrow(
      'No file in docs/user/ is published at /docs/nothing'
    )
  })
})

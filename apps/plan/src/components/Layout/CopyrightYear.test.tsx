import { describe, it, expect, vi, afterEach } from 'vitest'
import { act } from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import { render } from '@testing-library/react'
import { CopyrightYear } from './CopyrightYear'

/**
 * ESCSUITE-555: the footer is pre-rendered at build time, so its year would
 * freeze at the build's year. The server and the client's hydration render
 * both use the build year (so they match), and the client then shows this
 * year straight away.
 */
describe('CopyrightYear', () => {
  let root: Root | undefined

  afterEach(() => {
    act(() => root?.unmount())
    root = undefined
    document.body.innerHTML = ''
    vi.useRealTimers()
  })

  function laterYear() {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(__BUILD_YEAR__ + 1, 0, 2))
  }

  it('pre-renders the year the site was built in', () => {
    laterYear()
    expect(renderToString(<CopyrightYear />)).toBe(String(__BUILD_YEAR__))
  })

  it('renders this year in the browser', () => {
    laterYear()
    const { container } = render(<p><CopyrightYear /></p>)
    expect(container.textContent).toBe(String(__BUILD_YEAR__ + 1))
  })

  it('moves a pre-rendered year on to this year after hydrating, with no mismatch', async () => {
    const container = document.createElement('p')
    container.innerHTML = renderToString(<CopyrightYear />)
    document.body.appendChild(container)
    laterYear()
    const recoverable = vi.fn()
    const consoleError = vi.spyOn(console, 'error')

    await act(async () => {
      root = hydrateRoot(container, <CopyrightYear />, { onRecoverableError: recoverable })
    })

    expect(container.textContent).toBe(String(__BUILD_YEAR__ + 1))
    expect(recoverable).not.toHaveBeenCalled()
    expect(consoleError).not.toHaveBeenCalled()
  })
})

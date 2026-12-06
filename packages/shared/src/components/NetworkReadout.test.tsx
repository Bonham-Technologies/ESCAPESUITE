import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NetworkReadout } from './NetworkReadout'
import { getNetworkReport, resetNetworkWatch, startNetworkWatch, type NetworkWatchHost } from '../network/networkWatch'
import { EMPTY_NETWORK_REPORT } from '../network/networkLog'

// ESCSUITE-529: the readout CRAFT and ARTIST show in their help sheets.

type ObserverCallback = (list: { getEntries(): Array<{ name: string }> }) => void

function watchFakePage(host = 'escapesuite.tech') {
  let deliver: ObserverCallback = () => {}
  let violate: (event: Partial<SecurityPolicyViolationEvent>) => void = () => {}
  class FakeObserver {
    static supportedEntryTypes = ['resource']
    constructor(callback: ObserverCallback) {
      deliver = callback
    }
    observe() {}
  }
  startNetworkWatch({
    location: { protocol: 'https:', host },
    document: { addEventListener: (_type: string, listener: typeof violate) => { violate = listener } },
    PerformanceObserver: FakeObserver,
  } as unknown as NetworkWatchHost)
  return {
    requests: (...names: string[]) => act(() => deliver({ getEntries: () => names.map((name) => ({ name })) })),
    blocked: (blockedURI: string) => act(() => violate({ blockedURI, disposition: 'enforce' })),
  }
}

afterEach(() => {
  resetNetworkWatch()
  vi.unstubAllEnvs()
})

describe('NetworkReadout', () => {
  it('shows the count, live, and lists the sites behind a disclosure', async () => {
    const page = watchFakePage()
    render(<NetworkReadout />)

    expect(screen.getByText('This session: 0 requests')).toBeInTheDocument()
    expect(screen.getByText('No network requests yet.')).toBeInTheDocument()

    page.requests(
      'https://escapesuite.tech/_vercel/insights/script.js',
      'https://escapesuite.tech/_vercel/insights/view',
      'https://escapesuite.tech/craft/sw.js'
    )
    expect(screen.getByText('This session: 3 requests, all to this site')).toBeInTheDocument()

    // A native <details>: Enter or Space on its <summary> opens it.
    const summary = screen.getByText('This session: 3 requests, all to this site')
    expect(summary.tagName).toBe('SUMMARY')
    await userEvent.click(summary)
    const list = screen.getByRole('list', { name: 'Requests by site' })
    expect(list).toHaveTextContent('escapesuite.tech (this site): 3 requests, 2 of them Vercel Web Analytics')
  })

  it('counts blocked attempts and names their hosts', () => {
    const page = watchFakePage()
    render(<NetworkReadout />)
    expect(screen.getByText('Blocked attempts: 0')).toBeInTheDocument()
    page.blocked('https://example.com/collect')
    expect(screen.getByText('Blocked attempts: 1 (example.com)')).toBeInTheDocument()
  })

  it('says it is the page’s own report and links to the hosted limitations page', () => {
    watchFakePage()
    render(<NetworkReadout />)
    expect(screen.getByText(/the page’s own report/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'What it can’t see' })).toHaveAttribute(
      'href',
      '/limitations#network-readout'
    )
    const check = screen.getByRole('link', { name: 'Check for yourself' })
    expect(check).toHaveAttribute('href', '/limitations#check-it-yourself')
    // Opening the page must not navigate away from a recording or an edit.
    expect(check).toHaveAttribute('target', '_blank')
    expect(check).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('starts the watch itself if nothing started it', () => {
    expect(getNetworkReport()).toBe(EMPTY_NETWORK_REPORT)
    render(<NetworkReadout />)
    expect(getNetworkReport()).not.toBe(EMPTY_NETWORK_REPORT)
  })
})

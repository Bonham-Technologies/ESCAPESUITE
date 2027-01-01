import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Mock } from 'vitest';
import { sendToEditor } from './sendToEditor';
import { analytics } from './analytics';

vi.mock('./analytics', () => ({
  analytics: {
    recordingSentToEditor: vi.fn(),
  },
}));

/** Point window.location.search at a query string for one test. */
function withSearch(search: string): void {
  Object.defineProperty(window, 'location', {
    value: { ...window.location, search },
    writable: true,
    configurable: true,
  });
}

describe('sendToEditor', () => {
  let originalParent: typeof window.parent;
  let originalOpen: typeof window.open;
  let originalLocation: Location;
  let postMessage: Mock<Window['postMessage']>;
  let openSpy: Mock<Window['open']>;

  beforeEach(() => {
    vi.clearAllMocks();
    originalParent = window.parent;
    originalOpen = window.open;
    originalLocation = window.location;
    postMessage = vi.fn<Window['postMessage']>();
    openSpy = vi.fn<Window['open']>();
    window.open = openSpy;
  });

  afterEach(() => {
    Object.defineProperty(window, 'parent', {
      value: originalParent,
      writable: true,
      configurable: true,
    });
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
      configurable: true,
    });
    window.open = originalOpen;
  });

  it('records analytics regardless of embedding state', () => {
    sendToEditor('abc123');
    expect(analytics.recordingSentToEditor).toHaveBeenCalledTimes(1);
  });

  describe('when embedded', () => {
    beforeEach(() => {
      Object.defineProperty(window, 'parent', {
        value: { postMessage },
        writable: true,
        configurable: true,
      });
    });

    it('posts SEND_TO_EDITOR to the parent and does not open a window', () => {
      const result = sendToEditor('abc123');

      expect(postMessage).toHaveBeenCalledWith(
        { type: 'SEND_TO_EDITOR', payload: { id: 'abc123' } },
        '*'
      );
      expect(openSpy).not.toHaveBeenCalled();
      expect(result).toBe('posted');
    });

    it('addresses the post at a valid hostOrigin', () => {
      withSearch(`?hostOrigin=${encodeURIComponent('https://host.example')}`);

      sendToEditor('abc123');

      expect(postMessage).toHaveBeenCalledWith(
        { type: 'SEND_TO_EDITOR', payload: { id: 'abc123' } },
        'https://host.example'
      );
    });

    // ESCSUITE-176: `parseHostOrigin` normalises a trailing slash or a path
    // down to the origin now, rather than rejecting anything but a bare
    // origin — see `@escapesuite/shared/config`'s own tests.
    it('addresses the post at the normalised origin when hostOrigin carries a path', () => {
      withSearch(`?hostOrigin=${encodeURIComponent('https://host.example/app')}`);

      sendToEditor('abc123');

      expect(postMessage).toHaveBeenCalledWith(
        { type: 'SEND_TO_EDITOR', payload: { id: 'abc123' } },
        'https://host.example'
      );
    });

    it('falls back to the wildcard when hostOrigin cannot be parsed at all', () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      withSearch(`?hostOrigin=${encodeURIComponent('not a url')}`);

      sendToEditor('abc123');

      expect(postMessage).toHaveBeenCalledWith(
        { type: 'SEND_TO_EDITOR', payload: { id: 'abc123' } },
        '*'
      );
      warn.mockRestore();
    });
  });

  describe('when not embedded', () => {
    it('opens the editor with loadVideo and does not postMessage', () => {
      const replace = vi.fn();
      openSpy.mockReturnValue({ location: { href: 'about:blank', replace } } as never);

      const result = sendToEditor('abc123');

      expect(openSpy).toHaveBeenCalledWith('', 'escapeartist');
      expect(replace).toHaveBeenCalledWith(
        new URL('/artist/?loadVideo=abc123', window.location.href).href
      );
      expect(postMessage).not.toHaveBeenCalled();
      expect(result).toBe('opened');
    });
  });
});

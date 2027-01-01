// Which window "Open Editor" and "Open in Editor" end up in, and what happens
// to an editor that is already open (ESCSUITE-700). The windows are stand-ins;
// real ones are driven by `apps/e2e/tests/regressions/ESCSUITE-700.spec.ts` and
// `apps/e2e/tests/production/open-editor-keeps-work.spec.ts`.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { TAKE_HANDOFF_EVENT } from '@escapesuite/shared/config';

const { editorUrl } = vi.hoisted(() => ({ editorUrl: vi.fn() }));
vi.mock('@escapesuite/shared/config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@escapesuite/shared/config')>()),
  editorUrl,
}));

const here = (path: string): string => new URL(path, window.location.href).href;

/** A window as the other side of `window.open` sees it. */
const fakeWindow = (href: string | null, accepts = false) => {
  const win = {
    location: {
      get href(): string {
        if (href === null) throw new DOMException('cross-origin', 'SecurityError');
        return href;
      },
      replace: vi.fn(),
    },
    focus: vi.fn(),
    dispatchEvent: vi.fn((event: Event) => {
      if (href === null) throw new DOMException('cross-origin', 'SecurityError');
      if (accepts) event.preventDefault();
      return !event.defaultPrevented;
    }),
  };
  return win;
};

let open: ReturnType<typeof vi.spyOn>;
let openEditor: typeof import('./editorWindow').openEditor;
let openTakeInEditor: typeof import('./editorWindow').openTakeInEditor;

/** What `window.open('', 'escapeartist')` answers with. */
const named = (win: unknown) => open.mockReturnValue(win as never);

beforeEach(async () => {
  editorUrl.mockImplementation((params?: Record<string, string>) =>
    params ? `/artist/?${new URLSearchParams(params)}` : '/artist/'
  );
  open = vi.spyOn(window, 'open').mockReturnValue(null);
  // A fresh module per test: it remembers the window it last pointed.
  vi.resetModules();
  ({ openEditor, openTakeInEditor } = await import('./editorWindow'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('openEditor', () => {
  it('points a new window at the editor', () => {
    const win = fakeWindow('about:blank');
    named(win);

    openEditor();

    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith('', 'escapeartist');
    expect(win.location.replace).toHaveBeenCalledWith(here('/artist/'));
  });

  it.each(['/artist/', '/artist', '/artist/index.html', '/artist/?loadVideo=abc'])(
    'brings an editor at %s to the front without navigating it',
    (path) => {
      const win = fakeWindow(here(path));
      named(win);

      openEditor();

      expect(win.focus).toHaveBeenCalledTimes(1);
      expect(win.location.replace).not.toHaveBeenCalled();
      expect(open).toHaveBeenCalledTimes(1);
    }
  );

  it('does not point a window that is still loading a second time', () => {
    const win = fakeWindow('about:blank');
    named(win);
    openTakeInEditor('abc');

    openEditor();

    expect(win.location.replace).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
  });

  it('takes an unreadable window for the editor when the editor is on another origin', () => {
    editorUrl.mockReturnValue('https://editor.example/');
    const win = fakeWindow(null);
    named(win);

    openEditor();

    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['has gone to another site', () => fakeWindow(null)],
    ['holds another page of the suite', () => fakeWindow(here('/craft/'))],
    ['is this very window', () => window],
  ])('opens a separate editor when the named window %s', (_label, make) => {
    named(make());

    openEditor();

    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith('/artist/', '_blank');
  });

  it('does nothing more when the browser blocks the window', () => {
    openEditor();

    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe('openTakeInEditor', () => {
  it('points a new window at the editor with the take', () => {
    const win = fakeWindow('about:blank');
    named(win);

    expect(openTakeInEditor('abc')).toBe('opened');

    expect(win.location.replace).toHaveBeenCalledWith(here('/artist/?loadVideo=abc'));
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('hands the take to an open editor that accepts it, and brings it to the front', () => {
    const win = fakeWindow(here('/artist/'), true);
    named(win);

    expect(openTakeInEditor('abc')).toBe('handed-over');

    const event = win.dispatchEvent.mock.calls[0][0] as CustomEvent;
    expect(event.type).toBe(TAKE_HANDOFF_EVENT);
    expect(event.detail).toEqual({ id: 'abc' });
    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(win.location.replace).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('opens a second editor when the open one does not accept it', () => {
    const win = fakeWindow(here('/artist/'));
    named(win);

    expect(openTakeInEditor('abc')).toBe('opened');

    expect(win.location.replace).not.toHaveBeenCalled();
    expect(open).toHaveBeenLastCalledWith('/artist/?loadVideo=abc', '_blank');
  });

  it('opens a second editor when the open one is on another origin', () => {
    editorUrl.mockReturnValue('https://editor.example/?loadVideo=abc');
    const win = fakeWindow(null);
    named(win);

    expect(openTakeInEditor('abc')).toBe('opened');

    expect(win.location.replace).not.toHaveBeenCalled();
    expect(open).toHaveBeenLastCalledWith('https://editor.example/?loadVideo=abc', '_blank');
  });

  it('keeps the first of two takes sent before the editor has loaded', () => {
    const win = fakeWindow('about:blank');
    named(win);
    openTakeInEditor('first');

    openTakeInEditor('second');

    expect(win.location.replace).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenLastCalledWith('/artist/?loadVideo=second', '_blank');
  });

  it('opens a take once when its button is double-clicked', () => {
    const win = fakeWindow('about:blank');
    named(win);
    openTakeInEditor('abc');

    expect(openTakeInEditor('abc')).toBe('opened');

    expect(win.location.replace).toHaveBeenCalledTimes(1);
    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(2);
    expect(open).toHaveBeenLastCalledWith('', 'escapeartist');
  });

  it('goes back to an editor that was opened with the take and has not taken it in yet', () => {
    const win = fakeWindow(here('/artist/?loadVideo=abc'));
    named(win);

    expect(openTakeInEditor('abc')).toBe('opened');

    expect(win.focus).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('does nothing more when the browser blocks the window', () => {
    expect(openTakeInEditor('abc')).toBe('opened');
    expect(open).toHaveBeenCalledTimes(1);
  });
});

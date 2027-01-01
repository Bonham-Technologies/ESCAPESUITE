// The one ESCAPEARTIST window ESCAPECRAFT opens and comes back to.
//
// `window.open(url, 'escapeartist')` navigates a window of that name when there
// is one, which reloaded an editor full of work from a button that reads as "go
// to the editor" (ESCSUITE-700). So nothing here navigates a window that could
// hold work. `window.open('', name)` is asked instead: it answers with the
// existing window, untouched, or with a new blank one this module then points
// at the editor.
import { editorUrl, TAKE_HANDOFF_EVENT, type TakeHandoff } from '@escapesuite/shared/config';

const EDITOR_WINDOW_NAME = 'escapeartist';

/**
 * - `blank`: just made by the call, nothing in it yet;
 * - `loading`: blank, but already on its way to the editor from an earlier click;
 * - `editor`: an ESCAPEARTIST page;
 * - `other`: anything else that carries the name, including this very window
 *   (ESCAPECRAFT reached from the editor's own tab).
 */
type WindowHolds = 'blank' | 'loading' | 'editor' | 'other';

/** The window last pointed at the editor, for telling `loading` from `blank`, and the take it went with. */
let pointedAtEditor: { win: Window; take?: string } | null = null;

/** `/artist`, `/artist/` and `/artist/index.html` are one page. */
const pagePath = (pathname: string): string => pathname.replace(/\/(index\.html)?$/, '');

const whatItHolds = (win: Window): WindowHolds => {
  if (win === window) return 'other';
  const editor = new URL(editorUrl(), window.location.href);
  let href: string;
  try {
    href = win.location.href;
  } catch {
    // Another origin. That is where the editor lives when `VITE_EDITOR_URL`
    // says so (and on the dev servers); otherwise the tab has gone elsewhere.
    return editor.origin === window.location.origin ? 'other' : 'editor';
  }
  if (href === 'about:blank') return win === pointedAtEditor?.win ? 'loading' : 'blank';
  return pagePath(new URL(href).pathname) === pagePath(editor.pathname) ? 'editor' : 'other';
};

/** Point a blank window at the editor. `replace` leaves no blank page behind Back. */
const pointAtEditor = (win: Window, params?: Record<string, string>): void => {
  pointedAtEditor = { win, take: params?.loadVideo };
  win.location.replace(new URL(editorUrl(params), window.location.href).href);
};

/** Ask an open editor to take the recording in. True when it said yes. */
const handOver = (win: Window, id: string): boolean => {
  const detail: TakeHandoff = { id };
  try {
    return !win.dispatchEvent(new CustomEvent(TAKE_HANDOFF_EVENT, { detail, cancelable: true }));
  } catch {
    // An editor on another origin cannot be asked, or read this database.
    return false;
  }
};

/**
 * Was this window opened with this very take? Asked of one that did not accept
 * it: the take is then still on its way in there (the page is loading, or its
 * session question is open), so a double click must not open it twice.
 */
const isBringing = (win: Window, holds: WindowHolds, id: string): boolean => {
  if (holds === 'loading') return pointedAtEditor?.take === id;
  if (holds !== 'editor') return false;
  try {
    return new URL(win.location.href).searchParams.get('loadVideo') === id;
  } catch {
    return false; // An editor on another origin does not say.
  }
};

/**
 * "Open Editor": go to the editor that is open, as it was left, or open one.
 * A window of that name that has become something else is left alone.
 */
export const openEditor = (): void => {
  const win = window.open('', EDITOR_WINDOW_NAME);
  if (!win) return; // Pop-ups are blocked; the browser says so itself.
  switch (whatItHolds(win)) {
    case 'blank':
      pointAtEditor(win);
      break;
    case 'loading': // Perhaps with a take: pointing it again would drop that.
    case 'editor':
      win.focus();
      break;
    case 'other':
      window.open(editorUrl(), '_blank');
      break;
  }
};

/**
 * "Open in Editor": hand the take to the editor that is open, or open one with
 * it. An editor that cannot take it in now (still loading, its "Resume Previous
 * Session?" question unanswered, on another origin) keeps what it has, and the
 * take opens in a second editor, unless it is the very take that editor was
 * opened with.
 */
export const openTakeInEditor = (id: string): 'opened' | 'handed-over' => {
  const win = window.open('', EDITOR_WINDOW_NAME);
  if (!win) return 'opened';
  const holds = whatItHolds(win);
  if (holds === 'blank') {
    pointAtEditor(win, { loadVideo: id });
    return 'opened';
  }
  if (holds === 'editor' && handOver(win, id)) {
    win.focus();
    return 'handed-over';
  }
  if (isBringing(win, holds, id)) {
    win.focus();
    return 'opened';
  }
  window.open(editorUrl({ loadVideo: id }), '_blank');
  return 'opened';
};

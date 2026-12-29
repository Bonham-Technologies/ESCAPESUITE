/**
 * Call `onExpire` once the page has been visible for `ms` in one stretch;
 * returns the cancel.
 *
 * For a deadline on a media element that has nothing loaded yet. A browser may
 * put off loading it for as long as the tab is hidden (Chromium does), so time
 * spent hidden says nothing about the file: counting it failed an import, and
 * the sample project, whenever someone looked at another tab for longer than
 * the deadline (ESCSUITE-725).
 */
export function visibleDeadline(onExpire: () => void, ms: number): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', restart);
  };
  const restart = () => {
    clearTimeout(timer);
    if (document.visibilityState === 'hidden') return;
    timer = setTimeout(() => {
      cancel();
      onExpire();
    }, ms);
  };
  document.addEventListener('visibilitychange', restart);
  restart();
  return cancel;
}

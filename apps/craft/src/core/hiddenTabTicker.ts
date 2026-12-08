/**
 * A steady beat for drawing while the CRAFT tab is hidden (ESCSUITE-566).
 *
 * The compositor draws on `requestAnimationFrame`, which stops in a hidden
 * tab, and a page's own timers are throttled there (to about once a second in
 * Chromium). When the compositor's canvas is what a take records, a frozen
 * canvas is a frozen recording, so while the tab is hidden it is drawn on
 * these ticks instead.
 *
 * The ticks come from a dedicated worker's timer, which browsers do not
 * throttle the way they throttle a hidden page's. Like the take store's worker
 * (`takeStoreWorker.ts`) it is a source string started from a `blob:` URL: a
 * single-file build has no file to serve a worker from. Where no worker can be
 * started (no `Worker`, or a policy that refuses `blob:`), a page timer is the
 * fallback: throttled, but never frozen.
 *
 * The protocol is one message: the page sends the interval in milliseconds,
 * and the worker answers each interval with an empty tick; 0 stops it.
 */
export const HIDDEN_TAB_TICKER_SOURCE = `
let timer = 0;
self.onmessage = (event) => {
  clearInterval(timer);
  timer = event.data > 0 ? setInterval(() => self.postMessage(0), event.data) : 0;
};
`;

/** A running ticker; `stop()` ends it for good. */
export interface HiddenTabTicker {
  stop(): void;
}

/** Call `onTick` every `intervalMs`, from a worker where one can be started. */
export function startHiddenTabTicker(intervalMs: number, onTick: () => void): HiddenTabTicker {
  let worker: Worker | null = null;
  let url: string | null = null;
  let timer: ReturnType<typeof setInterval> | null = null;

  const endWorker = () => {
    if (worker) {
      worker.onmessage = null;
      worker.onerror = null;
      worker.terminate();
      worker = null;
    }
    if (url) {
      URL.revokeObjectURL(url);
      url = null;
    }
  };
  // Reached at most once: before `stop()`, whose `endWorker` drops the
  // error handler that is the only later way here.
  const fallBackToPageTimer = () => {
    endWorker();
    timer = setInterval(onTick, intervalMs);
  };

  if (typeof Worker === 'undefined') {
    fallBackToPageTimer();
  } else {
    try {
      url = URL.createObjectURL(new Blob([HIDDEN_TAB_TICKER_SOURCE], { type: 'text/javascript' }));
      worker = new Worker(url);
    } catch {
      fallBackToPageTimer();
    }
  }

  if (worker) {
    // `stop()` drops this handler, so no tick arrives after it.
    worker.onmessage = () => onTick();
    // A worker the policy refuses fails here, after the constructor returned.
    worker.onerror = (event) => {
      event.preventDefault?.();
      fallBackToPageTimer();
    };
    worker.postMessage(intervalMs);
  }

  return {
    stop() {
      endWorker();
      if (timer !== null) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}

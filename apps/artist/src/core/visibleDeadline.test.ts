import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { visibleDeadline } from './visibleDeadline';

describe('visibleDeadline (ESCSUITE-725)', () => {
  let visibility: DocumentVisibilityState;
  const turn = (state: DocumentVisibilityState) => {
    visibility = state;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  beforeEach(() => {
    vi.useFakeTimers();
    visibility = 'visible';
    vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('expires once, on time, on a page that stays visible', () => {
    const onExpire = vi.fn();
    visibleDeadline(onExpire, 1000);

    vi.advanceTimersByTime(999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);

    turn('hidden');
    turn('visible');
    vi.advanceTimersByTime(5000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('does not count the time the page is hidden, and starts over when it is back', () => {
    const onExpire = vi.fn();
    visibleDeadline(onExpire, 1000);

    vi.advanceTimersByTime(900);
    turn('hidden');
    vi.advanceTimersByTime(60_000);
    expect(onExpire).not.toHaveBeenCalled();

    turn('visible');
    vi.advanceTimersByTime(999);
    expect(onExpire).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('waits for the page to be seen when it starts hidden', () => {
    visibility = 'hidden';
    const onExpire = vi.fn();
    visibleDeadline(onExpire, 1000);

    vi.advanceTimersByTime(60_000);
    expect(onExpire).not.toHaveBeenCalled();
    turn('visible');
    vi.advanceTimersByTime(1000);
    expect(onExpire).toHaveBeenCalledTimes(1);
  });

  it('never expires once cancelled, hidden or visible', () => {
    const onExpire = vi.fn();
    const cancel = visibleDeadline(onExpire, 1000);
    cancel();
    vi.advanceTimersByTime(5000);
    turn('hidden');
    turn('visible');
    vi.advanceTimersByTime(5000);
    expect(onExpire).not.toHaveBeenCalled();
  });
});

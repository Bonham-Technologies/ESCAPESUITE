// The editor shell's transient status toast.
//
// One slot, not a queue: `showNotification` overwrites whatever is showing and
// opens a fresh three-second timer. The hook owns that timer — it is held in a
// ref so that showing a second notification can cancel the first one's clear
// (which would otherwise blank the newer message early) and so that unmounting
// leaves nothing armed.
//
// The ref is what makes both of those possible without touching identity:
// `showNotification` depends only on callbacks that never change, which
// `useTimelineHeight`/`useSessionRestore`/`useAppKeyboardShortcuts`/
// `useProjectActions`/`useHostIntegration` all rely on as a stable dependency.
//
// The toast paints below a dialog and its backdrop (`.notification` in
// `App.module.css`, ESCSUITE-675), so one raised while a dialog is up could
// come and go unseen. `holdNotifications(true)` therefore leaves the clear of
// any toast raised from then on unarmed, and `holdNotifications(false)`, when
// the dialog closes, gives it its three seconds. A toast already up when the
// dialog opens keeps the timer it has: the user has seen it.
//
// Its one effect exists only to clear the timer on unmount, so it may still sit
// anywhere in `App`'s hook order; it is second because every hook after it
// takes `showNotification` as a parameter.
import { useCallback, useEffect, useRef, useState } from 'react';

/** How a notification is styled, and how urgently it reads. */
export type NotificationType = 'info' | 'error' | 'success';

/** The toast currently showing. */
export interface Notification {
  message: string;
  type: NotificationType;
}

/** How long a toast stays up. */
const SHOW_MS = 3000;

/** Show a notification for three seconds. Defaults to `'info'`. */
export type ShowNotification = (message: string, type?: NotificationType) => void;

/** The toast, and the way to raise one. */
export interface NotificationApi {
  /** The notification to render, or `null` when nothing is showing. */
  notification: Notification | null;
  showNotification: ShowNotification;
  /** Say whether a dialog is open: a toast raised under one waits for it to close. */
  holdNotifications: (dialogOpen: boolean) => void;
}

export function useNotification(): NotificationApi {
  const [notification, setNotification] = useState<Notification | null>(null);
  /** The pending clear, so the next notification — or unmounting — can cancel it. */
  const clearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** A dialog is open, so a toast raised now is not timed until it closes. */
  const heldRef = useRef(false);
  /** The toast showing was raised under a dialog and has no clear armed yet. */
  const waitingRef = useRef(false);

  const armClear = useCallback(() => {
    clearTimerRef.current = setTimeout(() => setNotification(null), SHOW_MS);
  }, []);

  // Show notification
  //
  // The handle lives in a ref rather than in the closure, so this keeps an
  // identity that never changes while still being able to cancel the clear a
  // previous notification armed.
  const showNotification = useCallback((message: string, type: NotificationType = 'info') => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
    setNotification({ message, type });
    waitingRef.current = heldRef.current;
    if (!heldRef.current) armClear();
  }, [armClear]);

  const holdNotifications = useCallback((dialogOpen: boolean) => {
    heldRef.current = dialogOpen;
    if (dialogOpen || !waitingRef.current) return;
    waitingRef.current = false;
    armClear();
  }, [armClear]);

  // Leave nothing armed behind: a timer that outlived the hook would set state
  // on a component that has gone.
  useEffect(() => () => {
    if (clearTimerRef.current) clearTimeout(clearTimerRef.current);
  }, []);

  return { notification, showNotification, holdNotifications };
}

// The recorder's window-level keyboard shortcuts: R, P, S, M and Escape, each
// gated on the state the app is in.
//
// One effect, and the only window listener App itself binds (VideoPlayer binds its own while the playback dialog is open).
// While the "Float controls" window is open (ESCSUITE-400) the same listener is
// bound on that window too, so the keys answer whichever of the two has focus.
// Its dependency array
// is the whole set of handlers plus `state`, so the listener is torn down and
// re-bound whenever any of them changes identity — including on every change
// to `config`, which handleStartRecording depends on. That is the behaviour as
// it stands; the array is copied verbatim rather than trimmed.
import { useEffect } from 'react';
import { singleKeyIsOff } from '@escapesuite/shared/utils';
import type { RecordingState } from '../store/types';

export interface KeyboardShortcutsDeps {
  state: RecordingState;
  /** False while the Record button itself is disabled; R must agree with it. */
  canRecord: boolean;
  /**
   * True while either modal is on screen. A dialog is modal, so nothing behind
   * it may act on a key — R in particular used to put a screen-capture prompt
   * up from inside the Help dialog. The dialog's own keys (Escape, Tab) never
   * reach this listener at all: `useDialogBehaviour` stops them in the capture
   * phase, above the window.
   */
  modalOpen: boolean;
  handleStartRecording: () => void;
  handlePauseRecording: () => void;
  handleResumeRecording: () => void;
  handleStopRecording: () => void;
  cancelCountdown: () => void;
  handleCancelRecording: () => void;
  /** Mark this moment of the take (ESCSUITE-567). */
  handleMark: () => void;
  /**
   * The open "Float controls" Picture-in-Picture window, or null. Keys pressed
   * there never reach the page's window, so the listener is bound on it too.
   */
  floatingWindow?: Window | null;
}

export function useKeyboardShortcuts({
  state,
  canRecord,
  modalOpen,
  handleStartRecording,
  handlePauseRecording,
  handleResumeRecording,
  handleStopRecording,
  cancelCountdown,
  handleCancelRecording,
  handleMark,
  floatingWindow = null,
}: KeyboardShortcutsDeps): void {
  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore if typing in an input, or in a select, whose letters jump to an
      // option (the device pickers, ESCSUITE-511). Matched by tag name, not
      // `instanceof`: an element in the "Float controls" window (the speaker
      // notes box, ESCSUITE-533) belongs to that window's realm, and the
      // page's `HTMLTextAreaElement` does not match it.
      // A checkbox takes no text, and the legend's own switch is one
      // (ESCSUITE-663): the keys it turns back on work from where it left focus.
      const { tagName: tag, type } = (e.target ?? {}) as { tagName?: unknown; type?: unknown };
      if ((tag === 'INPUT' && type !== 'checkbox') || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
      }

      // A browser chord (Cmd/Ctrl+S save, +P print, +R reload) or a held key
      // is not a recorder shortcut (ESCSUITE-222). Shift is left alone: no
      // chord here uses it, and it must not disable a plain key.
      if (e.metaKey || e.ctrlKey || e.altKey || e.repeat) {
        return;
      }

      // R, P, S and M, while the legend's switch is off (ESCSUITE-663). Escape stays.
      if (singleKeyIsOff('escapecraft', e)) {
        return;
      }

      // A modal is in front; the app behind it is not taking keys.
      if (modalOpen) {
        return;
      }

      switch (e.key.toLowerCase()) {
        case 'r':
          if (state === 'idle' && canRecord) {
            handleStartRecording();
          }
          break;
        case 'p':
          if (state === 'recording') {
            handlePauseRecording();
          } else if (state === 'paused') {
            handleResumeRecording();
          }
          break;
        case 's':
          if (state === 'recording' || state === 'paused') {
            handleStopRecording();
          }
          break;
        case 'm':
          // Only while recording (ESCSUITE-567): a paused take has no frame on
          // screen to mark, and no other state has a take at all. The playback
          // dialog's own M (mute) never meets this one: a modal is open then,
          // and this listener has already returned above.
          if (state === 'recording') {
            handleMark();
          }
          break;
        case 'escape':
          if (state === 'countdown') {
            cancelCountdown();
            // The three states a take can actually be called off in, named
            // rather than excluded, so a state added later is inert here by
            // default. 'saving' is the one this list was written to leave out
            // (ESCSUITE-174): the take has already stopped and only the write
            // to storage remains, and the save does not read `cancelledRef`, so
            // a cancel there could not call the write off — it could only put
            // the app back to 'idle' behind it, unlocking the sidebar mid-write
            // and letting the finished save's own 'idle' land on whatever take
            // was started in the meantime. Same posture the Record button takes
            // in 'preparing'/'saving' (ESCSUITE-106). 'preparing' IS in the
            // list: the capture request is still outstanding there and the
            // attempt token makes the cancel stick (ESCSUITE-93/109).
          } else if (state === 'preparing' || state === 'recording' || state === 'paused') {
            handleCancelRecording();
          }
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    floatingWindow?.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      floatingWindow?.removeEventListener('keydown', handleKeyDown);
    };
  }, [state, canRecord, modalOpen, handleStartRecording, handlePauseRecording, handleResumeRecording, handleStopRecording, cancelCountdown, handleCancelRecording, handleMark, floatingWindow]);
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useDialogBehaviour } from '@escapesuite/shared/hooks';
import { holdScreenAwake } from '@escapesuite/shared/utils';
import { useEditorStore } from '../../store/projectStore';
import { captionStyleFor, captionWrapColumns, wrapCaptionText } from '../../core/captions';
import { soundTimingChanged } from '../../core/transcribeTiming';
import type { CaptionCue } from '../../core/captions';
import {
  getLocalRecognitionCtor,
  installLocalLanguagePack,
  probeLocalRecognition,
  transcriptionLanguage,
} from '../../core/speechRecognitionLocal';
import {
  canonicalLanguageTag,
  isListedTranscriptionLanguage,
  languageName,
  languagePackNotice,
  readStoredTranscriptionLanguage,
  storeTranscriptionLanguage,
  transcriptionLanguageOptions,
} from '../../core/transcriptionLanguage';
import { chooseModelFolder, matchModelFiles, mayPickModelFolder, openFolderInput, type PickedFile } from '../../core/speechModel/folder';
import type { SpeechModelEngine, SpeechModelStatus } from '../../core/speechModel/speechModelEngine';
import styles from './TranscribeControl.module.css';

/** What a press asks when the Captions track already holds captions (ESCSUITE-442). */
export const REPLACE_QUESTION = 'Replace the existing captions, or add to them?';

type Phase =
  | { kind: 'idle' }
  | { kind: 'question'; existing: number }
  | { kind: 'consent' }
  | { kind: 'installing' }
  | { kind: 'mixing'; percent: number }
  | { kind: 'listening'; played: number; total: number }
  /** ESCSUITE-607: the speech model's files being checked and started. */
  | { kind: 'loading'; status: SpeechModelStatus | null }
  /**
   * ESCSUITE-607: the speech model working through the mix. `status` while
   * the run's new worker checks the folder again (ESCSUITE-621): a Stop that
   * outlasted the grace ended the last one, so this run starts another.
   */
  | { kind: 'transcribing'; done: number; total: number; status?: SpeechModelStatus };

interface TranscribeControlProps {
  showNotification: (message: string, type: 'error' | 'success' | 'info') => void;
  /**
   * Told whenever the "Replace or add" dialog opens or closes (ESCSUITE-442),
   * so `App` can count it in `modalOpen`, as `ResolutionPicker`'s confirm
   * does. Optional: the dialog is complete without a listener.
   */
  onDialogOpenChange?: (open: boolean) => void;
}

function stoppedError(): DOMException {
  return new DOMException('Transcription stopped', 'AbortError');
}

/** Added to the finishing notice when the timeline's sound moved during the run (ESCSUITE-486). */
export const TIMELINE_CHANGED_NOTE =
  'The timeline changed while transcribing; the captions follow it as it was when you started.';

/** The abort reason the Stop button gives, so a run can tell it from a project replaced (ESCSUITE-484). */
const USER_STOP = 'user-stop';

/** The core's `TranscriptionCutShort` (ESCSUITE-484), known by name: the core is a dynamic import. */
interface CutShort {
  reason: Error;
  cues: CaptionCue[];
  stoppedAt: number;
}

function asCutShort(error: unknown): CutShort | null {
  if (!(error instanceof Error) || error.name !== 'TranscriptionCutShort') return null;
  const cut = error as Error & Partial<CutShort>;
  // `reason` is often a DOMException, from another realm in tests: no `instanceof`.
  if (!Array.isArray(cut.cues) || typeof cut.stoppedAt !== 'number' || typeof cut.reason !== 'object' || !cut.reason) {
    return null;
  }
  return { reason: cut.reason, cues: cut.cues, stoppedAt: cut.stoppedAt };
}

/** What the live region says while the speech model loads (ESCSUITE-607). */
function loadingText(status: SpeechModelStatus | null): string {
  if (!status) return 'Opening the speech model…';
  if (status.step === 'starting') return 'Starting the speech model…';
  return `Checking ${status.file} (${status.index + 1} of ${status.count})…`;
}

// A DOMException is not always an `Error` (another realm in tests): read its message all the same.
const messageOf = (error: unknown) =>
  typeof error === 'object' && error !== null && 'message' in error ? String(error.message) : String(error);

function clock(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/**
 * "Transcribe to captions" (ESCSUITE-404), in the timeline's controls.
 *
 * Renders **nothing** unless the browser has the on-device mode, decided by
 * static detection alone (`getLocalRecognitionCtor`): nothing on the API is
 * called until the user presses the button. `available()` must not run on
 * mount, because in a bare Chromium embedder it kills the page's renderer and
 * the whole editor with it, for people who never asked to transcribe. On the
 * press, `available()` is asked with `processLocally: true` for the language
 * chosen in the select beside the button (ESCSUITE-444: the browser's own
 * unless the user picked another, remembered in `localStorage`). `unavailable`
 * for the browser's own language, when it is one the list offers, hides the
 * control for good and says so; for any other language it says so and stays,
 * so another can be picked. The
 * transcription itself (`core/transcribe.ts`) is a dynamic `import()` on the
 * first click.
 *
 * A `downloadable` answer shows `languagePackNotice` first, and the browser
 * downloads the pack only when the user presses "Download language pack". The
 * cues land on the Captions track through `addCaptionCues`: one history
 * entry, so one undo takes the whole transcription back off.
 *
 * Stop while it listens, or a recogniser error then, keeps the captions heard
 * so far (ESCSUITE-484): the core hands them back in a `TranscriptionCutShort`
 * and the notice says how many were added and where it stopped. Stop while
 * the sound is prepared, or before anything was heard, adds nothing, and a
 * project replaced mid-run never gets any (ESCSUITE-432). **Replace** then
 * replaces only the captions before where it stopped.
 *
 * Edits during a run are allowed, but the cues are timed against the timeline
 * as it was at the start: when a media clip's place or length changed
 * meanwhile (`soundTimingChanged`), the finishing notice ends with
 * `TIMELINE_CHANGED_NOTE` and reads as info, not success (ESCSUITE-486).
 *
 * When the Captions track already holds text clips, a press first asks
 * `REPLACE_QUESTION` in a modal dialog (ESCSUITE-442): **Replace** has
 * `addCaptionCues` take the old ones off in the same write (so one undo still
 * puts them back), **Add** appends as before, and **Cancel** or Escape asks
 * the browser nothing. Before, a second run stacked a second copy of every
 * caption on the first, and both were drawn and burned into the export.
 *
 * ESCSUITE-607: "Speech model…" beside it, in every browser, takes a folder
 * holding the Whisper files the offline guide lists (the folder picker where
 * the page may open it, `<input webkitdirectory>` elsewhere). Once its files
 * are checked and the model is up, in a worker, "Transcribe to captions" uses
 * it, with no probe and no language pack, until "Forget speech model". With
 * no folder chosen, nothing else here changes: where the browser has no
 * on-device recogniser, "Speech model…" is the only thing shown. A run whose
 * worker had to be started again checks the folder again with "Stop
 * transcribing" still there (ESCSUITE-621).
 */
export function TranscribeControl({ showNotification, onDialogOpenChange }: TranscribeControlProps) {
  // ESCSUITE-444: the spoken language, chosen beside the button. Reading the
  // remembered choice touches storage only, never the speech API.
  const [browserLanguage] = useState(() => canonicalLanguageTag(transcriptionLanguage()) ?? 'en-US');
  const [lang, setLang] = useState(() => readStoredTranscriptionLanguage() ?? browserLanguage);
  const languages = useMemo(() => transcriptionLanguageOptions(lang, browserLanguage), [lang, browserLanguage]);
  const langName = languageName(lang);
  // Static detection only: calls nothing on the API (see above).
  const [supported] = useState(() => getLocalRecognitionCtor() !== null);
  // Set when a press finds on-device recognition unavailable for this language.
  const [hidden, setHidden] = useState(false);
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);
  // A stopped run lets go of the button at once (ESCSUITE-432), but the sound
  // it was mixing is mixed to the end before the core sees the stop. This
  // settles when that run has: the next run waits for it, so two mixes never
  // hold the timeline's sound in memory at once.
  const settlingRef = useRef<Promise<void> | null>(null);
  // One run at a time: a second press while the first is still asking the
  // browser (before the button turns into "Stop transcribing") is ignored.
  const runningRef = useRef(false);
  // The same, as state for the language select (ESCSUITE-444): the phase is
  // still idle while `available()` is being asked, and a language changed then
  // would leave the notice naming one language while another is installed.
  const [running, setRunning] = useState(false);
  // Nothing starts listening after the editor has gone, e.g. once a language
  // pack the user asked for finishes installing.
  const mountedRef = useRef(true);
  // The answer to REPLACE_QUESTION, for the run the answer starts — through
  // the language-pack notice and its download too, if one is needed.
  const replaceRef = useRef(false);
  const addCaptionCues = useEditorStore((state) => state.addCaptionCues);
  // ESCSUITE-607: the speech model in use, if the user chose a folder. Kept
  // for this editor session only: nothing about it is stored.
  const [model, setModel] = useState<SpeechModelEngine | null>(null);
  const modelRef = useRef<SpeechModelEngine | null>(null);
  // ESCSUITE-621: once the model is up, where its loading steps go: to the run
  // whose new worker is checking the folder again, or nowhere between runs.
  // `null` says that worker is up.
  const runStatusRef = useRef<((status: SpeechModelStatus | null) => void) | null>(null);

  // Keyboard focus. The main button stays one element while it reads
  // "Transcribe to captions" and "Stop transcribing", so focus stays on it. When
  // the element that had focus goes away (the notice closes, the pack finishes
  // installing), focus comes back to the main button, but only if it was in
  // this control and the user has not moved it elsewhere since.
  const containerRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLButtonElement>(null);
  const downloadRef = useRef<HTMLButtonElement>(null);
  const ownsFocusRef = useRef(false);
  useEffect(() => {
    const leave = (event: Event) => {
      if (!containerRef.current?.contains(event.target as Node)) ownsFocusRef.current = false;
    };
    document.addEventListener('focusin', leave);
    document.addEventListener('pointerdown', leave);
    return () => {
      document.removeEventListener('focusin', leave);
      document.removeEventListener('pointerdown', leave);
    };
  }, []);
  useEffect(() => {
    // The notice's own button takes focus when it opens: the button that opened it is disabled.
    if (phase.kind === 'consent') {
      downloadRef.current?.focus();
      return;
    }
    const active = document.activeElement;
    if (ownsFocusRef.current && (!active || active === document.body)) mainRef.current?.focus();
  }, [phase.kind]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);
  useEffect(
    () => () => {
      modelRef.current?.dispose();
      modelRef.current = null;
    },
    []
  );

  const transcribe = useCallback(async () => {
    const Recognition = model ? null : getLocalRecognitionCtor();
    if ((!model && !Recognition) || !mountedRef.current) return;
    const engine = model ? { model } : { Recognition: Recognition as NonNullable<typeof Recognition> };
    const replace = replaceRef.current;
    const controller = new AbortController();
    abortRef.current = controller;
    setPhase({ kind: 'mixing', percent: 0 });
    // ESCSUITE-474: keep the screen on until the run ends, however it ends.
    const awake = holdScreenAwake({ signal: controller.signal });
    // ESCSUITE-432: the run belongs to the project it was started in. The
    // control lives in the always-mounted timeline, so nothing else ends it:
    // New Project, Open, a host's LOAD_PROJECT or a session restore putting
    // another project in its place (a different `project.id`; Open passes
    // through New Project's fresh id even for a file of this same project)
    // aborts it at once. Ordinary edits, a rename and undo keep the id.
    const { id: projectId, timeline } = useEditorStore.getState().project;
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (state.project.id !== projectId) controller.abort();
    });
    // Settles the moment the run is stopped, so the button and the notice do
    // not wait for the core to notice (it cannot while the sound is mixed).
    // ESCSUITE-484: once it listens, the core settles on the abort at once,
    // handing back what it heard, so Stop waits for that instead. A project
    // replaced (no reason given) is never waited for: nothing is kept then.
    let listening = false;
    // ESCSUITE-621: the model's run has started a new worker, which checks the
    // folder again before it hears anything. The engine answers a Stop only
    // once that worker is up, and there is nothing to keep, so Stop does not
    // wait for it (the next run waits for the check to settle, as for a mix).
    // Once the worker is up (`null`), it is hearing, and Stop waits as usual.
    let restarting = false;
    const reportStatus = (status: SpeechModelStatus | null) => {
      if (controller.signal.aborted || !listening) return;
      restarting = status !== null;
      setPhase((now) =>
        now.kind !== 'transcribing'
          ? now
          : status
            ? { ...now, status }
            : { kind: 'transcribing', done: now.done, total: now.total }
      );
    };
    runStatusRef.current = reportStatus;
    const stopped = new Promise<never>((_, reject) => {
      controller.signal.addEventListener(
        'abort',
        () => {
          if (listening && !restarting && controller.signal.reason === USER_STOP) return;
          reject(stoppedError());
        },
        { once: true }
      );
    });
    // Handled even when the run ends before `stopped` is raced (an abort while loading).
    stopped.catch(() => {});
    try {
      const { transcribeTimeline } = await import('../../core/transcribe');
      // A run stopped while it mixed may still be mixing: wait for it first.
      const previous = settlingRef.current;
      if (previous) await Promise.race([previous, stopped]);
      if (controller.signal.aborted) throw stoppedError();
      const { clips, tracks } = timeline;
      const run = transcribeTimeline({
        clips,
        tracks,
        lang,
        ...engine,
        signal: controller.signal,
        onProgress: (stage, played, total) => {
          if (controller.signal.aborted) return;
          // ESCSUITE-607: the model's run, like the recogniser's, hands back
          // what it had on a Stop, so Stop waits for it too.
          if (stage !== 'mixing') {
            listening = true;
            restarting = false;
          }
          setPhase(
            stage === 'mixing'
              ? { kind: 'mixing', percent: total > 0 ? Math.floor((played / total) * 100) : 0 }
              : stage === 'listening'
                ? { kind: 'listening', played, total }
                : { kind: 'transcribing', done: played, total }
          );
        },
      });
      const settling = run.then(
        () => {},
        () => {}
      );
      settlingRef.current = settling;
      void settling.then(() => {
        if (settlingRef.current === settling) settlingRef.current = null;
      });
      // ESCSUITE-484: a Stop or a recogniser error mid-run hands back the
      // cues heard up to then; they are kept like a finished run's (one undo
      // takes them off), and the notice says where it stopped.
      let cues: CaptionCue[] | null;
      let cut: CutShort | null = null;
      try {
        cues = await Promise.race([run, stopped]);
      } catch (error) {
        cut = asCutShort(error);
        if (!cut) throw error;
        cues = cut.cues;
      }
      // Checked again here, not only by the subscription: nothing is ever
      // added to a project the sound was not heard in.
      // Only a user's Stop keeps what was heard; any other abort (the project
      // replaced, the control unmounted) adds nothing, whichever settled first.
      if (
        useEditorStore.getState().project.id !== projectId
        || (controller.signal.aborted && !(cut && controller.signal.reason === USER_STOP))
      ) {
        throw stoppedError();
      }
      if (cues === null) {
        showNotification('There is no sound on the timeline to transcribe.', 'info');
        return;
      }
      if (cues.length === 0) {
        showNotification('No speech was heard, so no captions were added.', 'info');
        return;
      }
      const { resolution, timeline: now } = useEditorStore.getState().project;
      const style = captionStyleFor(resolution);
      const columns = captionWrapColumns(resolution, style.fontSize);
      // ESCSUITE-484: Replace on a run cut short replaces only the captions
      // before where it stopped; the ones after it were never heard again, so
      // they stay (and the notice says so).
      const captionTrack = now.tracks.find((track) => track.kind === 'captions');
      const keptAfter =
        replace && cut && captionTrack
          ? now.clips.filter(
              (clip) =>
                clip.trackId === captionTrack.id && clip.overlayType === 'text' && clip.timelinePosition >= cut.stoppedAt
            ).length
          : 0;
      const result = addCaptionCues(
        cues.map((cue) => ({ ...cue, text: wrapCaptionText(cue.text, columns) })),
        style,
        // ESCSUITE-473: the track says what language it is in, for "Translate captions" and the sidecar's name.
        { replace: replace && cut ? { before: cut.stoppedAt } : replace, language: lang }
      );
      if (!result) {
        const locked = 'The Captions track is locked, so no captions were added.';
        // A recogniser error is still said, not only the lock (ESCSUITE-484).
        showNotification(cut && cut.reason.name !== 'AbortError' ? `${cut.reason.message} ${locked}` : locked, 'error');
        return;
      }
      const hidden = useEditorStore
        .getState()
        .project.timeline.tracks.some((track) => track.id === result.trackId && !track.visible);
      const count = `${result.added} caption${result.added !== 1 ? 's' : ''}`;
      const keptNote =
        cut && keptAfter > 0
          ? ` The ${keptAfter === 1 ? 'caption' : `${keptAfter} captions`} already there from ${clock(cut.stoppedAt)} on ${keptAfter === 1 ? 'was' : 'were'} kept.`
          : '';
      // ESCSUITE-486: the cues are timed against the timeline as it was at the
      // start. An edit since that moved its sound leaves them out of step, so
      // the notice says so rather than reading as a plain success.
      const changed = soundTimingChanged(timeline.clips, now.clips);
      const notes =
        keptNote + (hidden ? ' The Captions track is hidden.' : '') + (changed ? ` ${TIMELINE_CHANGED_NOTE}` : '');
      const done = changed ? 'info' : 'success';
      if (!cut) {
        showNotification(`Transcribed ${count} onto the Captions track.${notes}`, done);
      } else if (cut.reason.name === 'AbortError') {
        showNotification(
          `Transcription stopped at ${clock(cut.stoppedAt)}. Added ${count} heard before then to the Captions track.${notes}`,
          done
        );
      } else {
        showNotification(
          `${cut.reason.message} It stopped at ${clock(cut.stoppedAt)}. Added ${count} heard before then to the Captions track.${notes}`,
          'error'
        );
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        showNotification('Transcription stopped. No captions were added.', 'info');
      } else if (error instanceof Error && error.name === 'TranscriptionError') {
        showNotification(error.message, 'error');
      } else {
        console.error('Transcription failed:', error);
        showNotification('Could not transcribe the timeline.', 'error');
      }
    } finally {
      awake.release();
      unsubscribe();
      if (runStatusRef.current === reportStatus) runStatusRef.current = null;
      if (abortRef.current === controller) abortRef.current = null;
      setPhase({ kind: 'idle' });
    }
  }, [addCaptionCues, lang, model, showNotification]);

  const install = useCallback(async () => {
    setPhase({ kind: 'installing' });
    const installed = await installLocalLanguagePack(lang);
    if (!mountedRef.current) return;
    if (!installed) {
      setPhase({ kind: 'idle' });
      showNotification('The speech language pack could not be installed.', 'error');
      return;
    }
    await transcribe();
  }, [lang, showNotification, transcribe]);

  const probe = useCallback(async () => {
    // The first call on the API, only ever on a press, and asked on every
    // press: a pack may have been installed, or removed, since the last one.
    const answer = await probeLocalRecognition(lang);
    if (!mountedRef.current) return;
    if (answer === 'available') await transcribe();
    else if (answer === 'downloadable') setPhase({ kind: 'consent' });
    else if (answer === 'downloading') await install();
    else if (lang === browserLanguage && isListedTranscriptionLanguage(lang)) {
      // One of the languages Chrome offers packs for, and the browser's own:
      // this browser has no on-device recognition worth offering.
      setHidden(true);
      showNotification('On-device speech recognition is not available in this browser.', 'info');
    } else {
      // Another language than the browser's, or a browser language the list
      // lacks (ESCSUITE-444): this one cannot be had, but another may, so the
      // control stays.
      showNotification(`On-device speech recognition is not available for ${languageName(lang)} in this browser.`, 'info');
    }
  }, [browserLanguage, install, lang, showNotification, transcribe]);

  // ESCSUITE-607: with a speech model, nothing is asked of the browser first.
  const begin = useCallback(() => (model ? transcribe() : probe()), [model, probe, transcribe]);

  const start = useCallback(async () => {
    const { tracks, clips } = useEditorStore.getState().project.timeline;
    const captionTrack = tracks.find((t) => t.kind === 'captions');
    if (captionTrack?.locked) {
      showNotification('The Captions track is locked, so no captions were added.', 'error');
      return;
    }
    // ESCSUITE-442: captions already there are not stacked on without asking.
    // Text clips only, as Replace removes: a video or audio clip moved onto
    // the track is not a caption and stays.
    const existing = captionTrack
      ? clips.filter((clip) => clip.trackId === captionTrack.id && clip.overlayType === 'text').length
      : 0;
    if (existing > 0) {
      setPhase({ kind: 'question', existing });
      return;
    }
    replaceRef.current = false;
    await begin();
  }, [begin, showNotification]);

  const runOnce = useCallback(async (task: () => Promise<void>) => {
    if (runningRef.current) return;
    runningRef.current = true;
    setRunning(true);
    try {
      await task();
    } finally {
      runningRef.current = false;
      setRunning(false);
    }
  }, []);

  // ESCSUITE-607: check the picked folder's files, then start the model in its worker.
  const startModel = useCallback(
    async (picked: PickedFile[]) => {
      let files;
      try {
        files = matchModelFiles(picked);
      } catch (error) {
        showNotification(messageOf(error), 'error');
        return;
      }
      setPhase({ kind: 'loading', status: null });
      // ESCSUITE-621: only this first load is the `loading` phase, which has
      // no Stop. Later steps come from a worker a run restarted, and that run
      // shows them with its Stop (`runStatusRef`).
      let loaded = false;
      try {
        const { loadSpeechModel } = await import('../../core/speechModel/speechModelEngine');
        const engine = await loadSpeechModel(files, {
          onStatus: (status) => {
            if (!mountedRef.current) return;
            if (loaded) runStatusRef.current?.(status);
            else setPhase({ kind: 'loading', status });
          },
          onReady: () => {
            if (mountedRef.current && loaded) runStatusRef.current?.(null);
          },
        });
        loaded = true;
        if (!mountedRef.current) {
          engine.dispose();
          return;
        }
        modelRef.current?.dispose();
        modelRef.current = engine;
        setModel(engine);
        showNotification(`${engine.name} is ready: Transcribe to captions now uses it, on this device.`, 'success');
      } catch (error) {
        showNotification(`The speech model could not be used. ${messageOf(error)}`, 'error');
      } finally {
        if (mountedRef.current) setPhase({ kind: 'idle' });
      }
    },
    [showNotification]
  );

  const chooseFolder = useCallback(async () => {
    if (!mayPickModelFolder()) {
      // Firefox, Safari, and a frame that may not open pickers: a folder input,
      // in the page only while the chooser is open.
      openFolderInput((picked) => void runOnce(() => startModel(picked)));
      return;
    }
    let picked: PickedFile[] | null;
    try {
      picked = await chooseModelFolder();
    } catch (error) {
      showNotification(`Could not open the folder: ${messageOf(error)}`, 'error');
      return;
    }
    if (picked) await startModel(picked);
  }, [runOnce, showNotification, startModel]);

  const forgetModel = useCallback(() => {
    const name = modelRef.current?.name ?? 'the speech model';
    modelRef.current?.dispose();
    modelRef.current = null;
    setModel(null);
    showNotification(`Stopped using ${name}.`, 'info');
  }, [showNotification]);

  const cancelQuestion = useCallback(() => setPhase({ kind: 'idle' }), []);
  const answerQuestion = (replace: boolean) => {
    replaceRef.current = replace;
    setPhase({ kind: 'idle' });
    void runOnce(begin);
  };

  // The dialog's trap, initial focus (Cancel, the first button), Escape as
  // Cancel and focus back to the main button, as every editor modal has them.
  const questionOpen = phase.kind === 'question';
  const dialogRef = useDialogBehaviour(cancelQuestion, questionOpen);

  // Reported to `App` from the flag itself, with a cleanup, for the reasons
  // `ResolutionPicker` gives: it cannot drift from what is on screen, and an
  // unmount with the dialog up still reports it gone.
  const onDialogOpenChangeRef = useRef(onDialogOpenChange);
  useEffect(() => {
    onDialogOpenChangeRef.current = onDialogOpenChange;
  }, [onDialogOpenChange]);
  useEffect(() => {
    if (!questionOpen) return;
    onDialogOpenChangeRef.current?.(true);
    return () => onDialogOpenChangeRef.current?.(false);
  }, [questionOpen]);

  // ESCSUITE-607: the browser's path where it has one, the model's once chosen.
  const canTranscribe = model !== null || (supported && !hidden);
  const busy = phase.kind === 'mixing' || phase.kind === 'listening' || phase.kind === 'transcribing';
  // A live region that is always there, so each new phase is announced; the
  // running clock and the mix's percentage sit outside it so they are not read
  // out at every step.
  const status =
    phase.kind === 'mixing'
      ? 'Preparing the sound…'
      : phase.kind === 'listening'
        ? 'Transcribing on this device…'
        : phase.kind === 'installing'
          ? 'Downloading the speech language pack…'
          : phase.kind === 'loading'
            ? loadingText(phase.status)
            : phase.kind === 'transcribing'
              ? phase.status
                ? loadingText(phase.status)
                : `Transcribing with ${model?.name ?? 'the speech model'} on this device…`
              : '';
  return (
    <div
      ref={containerRef}
      className={styles.transcribe}
      onFocus={() => {
        ownsFocusRef.current = true;
      }}
    >
      <span className={styles.status} aria-live="polite" aria-atomic="true">
        {status}
      </span>
      {phase.kind === 'mixing' && <span className={styles.status}>{`${phase.percent}%`}</span>}
      {phase.kind === 'listening' && (
        <span className={styles.status}>{`${clock(phase.played)} / ${clock(phase.total)}`}</span>
      )}
      {phase.kind === 'transcribing' && !phase.status && (
        <span className={styles.status}>{`${clock(phase.done)} / ${clock(phase.total)}`}</span>
      )}
      {canTranscribe && (
        <select
          className={styles.language}
          aria-label="Transcription language"
          title="The language spoken in the timeline's sound"
          value={lang}
          // Fixed while anything is under way, so the notice names, and the run
          // hears, the language that was chosen when the button was pressed.
          disabled={running || phase.kind !== 'idle'}
          onChange={(event) => {
            setLang(event.target.value);
            storeTranscriptionLanguage(event.target.value);
          }}
        >
          {languages.map((tag) => (
            <option key={tag} value={tag}>
              {languageName(tag)}
            </option>
          ))}
        </select>
      )}
      {canTranscribe && phase.kind !== 'installing' && phase.kind !== 'loading' && (
        <button
          ref={mainRef}
          type="button"
          className={styles.button}
          onClick={busy ? () => abortRef.current?.abort(USER_STOP) : () => void runOnce(start)}
          disabled={phase.kind === 'consent'}
          title={
            busy
              ? undefined
              : model
                ? `Make captions from the timeline's sound with ${model.name}, from your folder, on this device (${langName})`
                : `Make captions from the timeline's sound with your browser's on-device speech recognition (${langName})`
          }
        >
          {busy ? 'Stop transcribing' : 'Transcribe to captions'}
        </button>
      )}
      {!busy && phase.kind !== 'loading' && phase.kind !== 'installing' && (
        <button
          type="button"
          className={styles.button}
          onClick={model ? forgetModel : () => void runOnce(chooseFolder)}
          disabled={running || phase.kind !== 'idle'}
          title={
            model
              ? `Stop using ${model.name}`
              : 'Transcribe with a Whisper speech model from a folder on this device: works offline, in any browser'
          }
        >
          {model ? 'Forget speech model' : 'Speech model…'}
        </button>
      )}
      {phase.kind === 'question' && (
        <div className={styles.overlay}>
          <div
            ref={dialogRef}
            tabIndex={-1}
            className={styles.dialog}
            role="dialog"
            aria-modal="true"
            aria-labelledby="transcribe-replace-title"
          >
            <h2 className={styles.dialogTitle} id="transcribe-replace-title">
              {REPLACE_QUESTION}
            </h2>
            <p className={styles.dialogMessage}>
              {`The Captions track already has ${phase.existing} caption${phase.existing !== 1 ? 's' : ''}.`}
            </p>
            <div className={styles.dialogActions}>
              <button type="button" className={styles.dialogButton} onClick={cancelQuestion}>
                Cancel
              </button>
              <button type="button" className={styles.dialogButton} onClick={() => answerQuestion(false)}>
                Add
              </button>
              <button type="button" className={styles.dialogPrimary} onClick={() => answerQuestion(true)}>
                Replace
              </button>
            </div>
          </div>
        </div>
      )}
      {phase.kind === 'consent' && (
        <div className={styles.notice} role="group" aria-label="Speech language pack">
          <p className={styles.noticeText}>{languagePackNotice(langName)}</p>
          <div className={styles.noticeActions}>
            <button type="button" className={styles.button} onClick={() => setPhase({ kind: 'idle' })}>
              Cancel
            </button>
            <button type="button" ref={downloadRef} className={styles.primary} onClick={() => void runOnce(install)}>
              Download language pack
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

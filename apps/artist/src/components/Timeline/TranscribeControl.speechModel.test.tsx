// ESCSUITE-607: "Speech model…" beside "Transcribe to captions". A folder
// holding the documented Whisper files starts the model in a worker; the
// transcription then uses it, in any browser, with nothing asked of the
// browser's recogniser and nothing downloaded.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { TranscribeControl } from './TranscribeControl';
import { useEditorStore } from '../../store/projectStore';
import { resetStoreForTest } from '../../test/fixtures/projectStore';
import type { CaptionCue } from '../../core/captions';
import type { TranscribeTimelineOptions } from '../../core/transcribe';
import { SPEECH_MODEL } from '../../core/speechModel/manifest';
import type { SpeechModelEngine, SpeechModelEngineOptions } from '../../core/speechModel/speechModelEngine';
import type { SpeechModelFiles } from '../../core/speechModel/manifest';

const transcribeTimeline = vi.fn<(options: TranscribeTimelineOptions) => Promise<CaptionCue[] | null>>();
vi.mock('../../core/transcribe', () => ({
  transcribeTimeline: (options: TranscribeTimelineOptions) => transcribeTimeline(options),
}));

const loadSpeechModel = vi.fn<(files: SpeechModelFiles<File>, options?: SpeechModelEngineOptions) => Promise<SpeechModelEngine>>();
vi.mock('../../core/speechModel/speechModelEngine', () => ({
  loadSpeechModel: (files: SpeechModelFiles<File>, options?: SpeechModelEngineOptions) => loadSpeechModel(files, options),
}));

const available = vi.fn<(options: unknown) => Promise<string>>();

function installRecognition() {
  function SpeechRecognition() {}
  Object.defineProperty(SpeechRecognition.prototype, 'processLocally', { value: false, writable: true });
  Object.assign(SpeechRecognition, { available, install: vi.fn() });
  vi.stubGlobal('SpeechRecognition', SpeechRecognition);
}

function noRecognition() {
  vi.stubGlobal('SpeechRecognition', undefined);
  vi.stubGlobal('webkitSpeechRecognition', undefined);
}

/** A File of the given size, without holding its bytes, inside a picked folder. */
function sized(name: string, bytes: number, folder = 'whisper-base'): File {
  const file = new File([], name);
  Object.defineProperty(file, 'size', { value: bytes });
  Object.defineProperty(file, 'webkitRelativePath', { value: `${folder}/${name}` });
  return file;
}

/** The six documented files, as a folder input hands them over. */
const modelFolder = () => SPEECH_MODEL.files.map((f) => sized(f.name, f.bytes));

function fakeEngine() {
  const dispose = vi.fn<() => void>();
  const engine: SpeechModelEngine = { name: 'Whisper base', transcribe: vi.fn(), dispose };
  return Object.assign(engine, { dispose });
}

const CUES: CaptionCue[] = [{ start: 1, end: 3, text: 'hello from whisper' }];

function renderControl() {
  const showNotification = vi.fn();
  const view = render(<TranscribeControl showNotification={showNotification} />);
  return { showNotification, ...view };
}

const folderInput = () => screen.getByLabelText<HTMLInputElement>('Speech model folder');
const captionClips = () => {
  const { tracks, clips } = useEditorStore.getState().project.timeline;
  const captionTrack = tracks.find((t) => t.kind === 'captions');
  return captionTrack ? clips.filter((c) => c.trackId === captionTrack.id) : [];
};

/** Choose the model folder through the input, as Firefox and Safari do, and wait for the model. */
async function chooseFolder(user: ReturnType<typeof userEvent.setup>, files = modelFolder()) {
  const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
  await user.click(screen.getByRole('button', { name: 'Speech model…' }));
  expect(click).toHaveBeenCalled();
  click.mockRestore();
  await user.upload(folderInput(), files);
}

beforeEach(() => {
  resetStoreForTest();
  localStorage.clear();
  available.mockReset();
  transcribeTimeline.mockReset();
  loadSpeechModel.mockReset();
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker;
});

describe('TranscribeControl: a speech model folder (ESCSUITE-607)', () => {
  it('adds a whole-folder input to the page only while choosing, so the editor never holds two file inputs', async () => {
    const user = userEvent.setup();
    noRecognition();
    loadSpeechModel.mockResolvedValue(fakeEngine());
    renderControl();
    const fileInputs = () => document.querySelectorAll('input[type="file"]');
    expect(fileInputs()).toHaveLength(0);
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Speech model…' }));
    const input = folderInput();
    expect(click).toHaveBeenCalledTimes(1);
    click.mockRestore();
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('webkitdirectory');
    expect(input).toHaveAttribute('multiple');
    expect(input).not.toBeVisible();
    await user.upload(input, modelFolder());
    expect(fileInputs()).toHaveLength(0);
    expect(await screen.findByRole('button', { name: 'Forget speech model' })).toBeInTheDocument();
  });

  it('starts the model from the folder, says each step, then offers to transcribe with it', async () => {
    const user = userEvent.setup();
    noRecognition();
    let finish: (engine: SpeechModelEngine) => void = () => {};
    let options: SpeechModelEngineOptions | undefined;
    loadSpeechModel.mockImplementation((_files, o) => {
      options = o;
      return new Promise((resolve) => (finish = resolve));
    });
    const { showNotification } = renderControl();
    await chooseFolder(user);

    expect(await screen.findByText('Opening the speech model…')).toHaveAttribute('aria-live', 'polite');
    act(() => options?.onStatus?.({ step: 'checking', file: 'vocab.json', index: 2, count: 6 }));
    expect(screen.getByText('Checking vocab.json (3 of 6)…')).toBeInTheDocument();
    act(() => options?.onStatus?.({ step: 'starting' }));
    expect(screen.getByText('Starting the speech model…')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    const [files] = loadSpeechModel.mock.calls[0];
    expect(Object.keys(files).sort()).toEqual(['config', 'decoder', 'encoder', 'generation', 'runtime', 'vocab']);
    expect(files.encoder.name).toBe('encoder_model_quantized.onnx');

    await act(async () => finish(fakeEngine()));
    expect(showNotification).toHaveBeenCalledWith('Whisper base is ready: Transcribe to captions now uses it, on this device.', 'success');
    expect(screen.getByRole('button', { name: 'Transcribe to captions' })).toHaveAttribute(
      'title',
      "Make captions from the timeline's sound with Whisper base, from your folder, on this device (English (United States))"
    );
    expect(screen.getByRole('combobox', { name: 'Transcription language' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Forget speech model' })).toBeEnabled();
  });

  it('transcribes with the model, asking the browser nothing, and lands the cues', async () => {
    const user = userEvent.setup();
    installRecognition();
    const engine = fakeEngine();
    loadSpeechModel.mockResolvedValue(engine);
    let progress: TranscribeTimelineOptions['onProgress'];
    let finish: (cues: CaptionCue[]) => void = () => {};
    transcribeTimeline.mockImplementation((options) => {
      progress = options.onProgress;
      return new Promise((resolve) => (finish = resolve));
    });
    const { showNotification } = renderControl();
    await chooseFolder(user);
    await screen.findByRole('button', { name: 'Forget speech model' });

    await user.click(screen.getByRole('button', { name: 'Transcribe to captions' }));
    const options = transcribeTimeline.mock.calls[0][0];
    expect(options.model).toBe(engine);
    expect(options.Recognition).toBeUndefined();
    expect(options.lang).toBe(navigator.language);
    expect(available).not.toHaveBeenCalled();

    act(() => progress?.('transcribing', 65, 600));
    expect(screen.getByText('Transcribing with Whisper base on this device…')).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByText('1:05 / 10:00')).not.toHaveAttribute('aria-live');
    // Neither folder button while it runs.
    expect(screen.queryByRole('button', { name: 'Forget speech model' })).not.toBeInTheDocument();

    await act(async () => finish(CUES));
    expect(showNotification).toHaveBeenCalledWith('Transcribed 1 caption onto the Captions track.', 'success');
    expect(captionClips()).toHaveLength(1);
  });

  it('keeps what the model transcribed before a Stop', async () => {
    const user = userEvent.setup();
    noRecognition();
    loadSpeechModel.mockResolvedValue(fakeEngine());
    transcribeTimeline.mockImplementation(({ signal, onProgress }) => {
      onProgress?.('mixing', 100, 100);
      onProgress?.('transcribing', 3, 600);
      return new Promise((_, reject) => {
        signal?.addEventListener('abort', () => {
          const reason = new DOMException('Transcription cancelled', 'AbortError');
          reject(Object.assign(new Error(reason.message), { name: 'TranscriptionCutShort', reason, cues: CUES, stoppedAt: 3 }));
        });
      });
    });
    const { showNotification } = renderControl();
    await chooseFolder(user);
    await user.click(await screen.findByRole('button', { name: 'Transcribe to captions' }));
    await user.click(await screen.findByRole('button', { name: 'Stop transcribing' }));
    await waitFor(() =>
      expect(showNotification).toHaveBeenCalledWith(
        'Transcription stopped at 0:03. Added 1 caption heard before then to the Captions track.',
        'success'
      )
    );
    expect(captionClips()).toHaveLength(1);
  });

  describe('a run that restarts the worker (ESCSUITE-621)', () => {
    // After a Stop that outlasted the grace, the worker was terminated; the
    // next run starts a new one, which checks every file again. The engine
    // reports those checks through the onStatus given when the model loaded.
    async function restartingRun(user: ReturnType<typeof userEvent.setup>) {
      let options: SpeechModelEngineOptions | undefined;
      loadSpeechModel.mockImplementation(async (_files, o) => {
        options = o;
        return fakeEngine();
      });
      let progress: TranscribeTimelineOptions['onProgress'];
      let finish: (cues: CaptionCue[]) => void = () => {};
      let restarted: () => void = () => {};
      transcribeTimeline.mockImplementation((run) => {
        progress = run.onProgress;
        run.onProgress?.('mixing', 100, 100);
        run.onProgress?.('transcribing', 0, 600);
        return new Promise<CaptionCue[]>((resolve, reject) => {
          finish = resolve;
          // As the engine does: a Stop during the restart is answered once the new worker is up.
          restarted = () => {
            if (run.signal?.aborted) reject(new DOMException('Transcription cancelled', 'AbortError'));
          };
        });
      });
      const view = renderControl();
      await chooseFolder(user);
      await user.click(await screen.findByRole('button', { name: 'Transcribe to captions' }));
      await screen.findByText('Transcribing with Whisper base on this device…');
      const status = (s: Parameters<NonNullable<SpeechModelEngineOptions['onStatus']>>[0]) =>
        act(() => options?.onStatus?.(s));
      const ready = () => act(() => options?.onReady?.());
      return { ...view, status, ready, progress: () => progress, finish: (cues: CaptionCue[]) => finish(cues), restarted: () => restarted() };
    }

    it('once the new worker is up, Stop waits for the run and keeps what it heard, as any run does', async () => {
      const user = userEvent.setup();
      noRecognition();
      let cutShort: () => void = () => {};
      let options: SpeechModelEngineOptions | undefined;
      loadSpeechModel.mockImplementation(async (_files, o) => {
        options = o;
        return fakeEngine();
      });
      transcribeTimeline.mockImplementation(({ signal, onProgress }) => {
        onProgress?.('mixing', 100, 100);
        onProgress?.('transcribing', 0, 600);
        return new Promise((_, reject) => {
          // The worker answers the Stop with the first window's segments, a moment later.
          cutShort = () => {
            const reason = new DOMException('Transcription cancelled', 'AbortError');
            reject(Object.assign(new Error(reason.message), { name: 'TranscriptionCutShort', reason, cues: CUES, stoppedAt: 3 }));
          };
          signal?.addEventListener('abort', () => setTimeout(cutShort, 0));
        });
      });
      const { showNotification } = renderControl();
      await chooseFolder(user);
      await user.click(await screen.findByRole('button', { name: 'Transcribe to captions' }));
      act(() => options?.onStatus?.({ step: 'starting' }));
      expect(screen.getByText('Starting the speech model…')).toBeInTheDocument();
      // The restarted worker is up and working on the first window: the line and the clock come back.
      act(() => options?.onReady?.());
      expect(screen.getByText('Transcribing with Whisper base on this device…')).toBeInTheDocument();
      expect(screen.getByText('0:00 / 10:00')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Stop transcribing' }));
      await waitFor(() =>
        expect(showNotification).toHaveBeenCalledWith(
          'Transcription stopped at 0:03. Added 1 caption heard before then to the Captions track.',
          'success'
        )
      );
      expect(captionClips()).toHaveLength(1);
    });

    it('ignores the first load\'s ready, and a ready with no run in progress', async () => {
      const user = userEvent.setup();
      noRecognition();
      let options: SpeechModelEngineOptions | undefined;
      loadSpeechModel.mockImplementation(async (_files, o) => {
        options = o;
        o?.onReady?.();
        return fakeEngine();
      });
      const { showNotification } = renderControl();
      await chooseFolder(user);
      expect(await screen.findByRole('button', { name: 'Transcribe to captions' })).toBeEnabled();
      act(() => options?.onReady?.());
      expect(screen.getByRole('button', { name: 'Transcribe to captions' })).toBeEnabled();
      expect(showNotification).toHaveBeenCalledTimes(1);
    });

    it('keeps Stop while the new worker checks the folder again, and Stop ends the run at once, adding nothing', async () => {
      const user = userEvent.setup();
      noRecognition();
      const { showNotification, status, restarted } = await restartingRun(user);

      status({ step: 'checking', file: 'encoder_model_quantized.onnx', index: 3, count: 6 });
      expect(screen.getByText('Checking encoder_model_quantized.onnx (4 of 6)…')).toHaveAttribute('aria-live', 'polite');
      const stop = screen.getByRole('button', { name: 'Stop transcribing' });
      // Neither folder button while it runs, as before.
      expect(screen.queryByRole('button', { name: 'Forget speech model' })).not.toBeInTheDocument();

      await user.click(stop);
      // Nothing was heard yet in this run, so it does not wait for the folder check to finish.
      await waitFor(() => expect(showNotification).toHaveBeenCalledWith('Transcription stopped. No captions were added.', 'info'));
      expect(screen.getByRole('button', { name: 'Transcribe to captions' })).toBeEnabled();
      expect(screen.getByRole('button', { name: 'Forget speech model' })).toBeEnabled();

      // The new worker finishes its check after the run has ended: the control stays as it is.
      status({ step: 'checking', file: 'decoder_model_merged_quantized.onnx', index: 4, count: 6 });
      status({ step: 'starting' });
      await act(async () => restarted());
      expect(screen.queryByText(/Checking|Starting the speech model/)).not.toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Transcribe to captions' })).toBeEnabled();
      expect(captionClips()).toHaveLength(0);
      expect(showNotification).toHaveBeenCalledTimes(2); // "is ready", then the stop
    });

    it('goes back to the running clock at the first progress, and finishes as usual', async () => {
      const user = userEvent.setup();
      noRecognition();
      const { showNotification, status, progress, finish } = await restartingRun(user);

      status({ step: 'starting' });
      expect(screen.getByText('Starting the speech model…')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Stop transcribing' })).toBeInTheDocument();

      act(() => progress()?.('transcribing', 65, 600));
      expect(screen.getByText('Transcribing with Whisper base on this device…')).toBeInTheDocument();
      expect(screen.getByText('1:05 / 10:00')).toBeInTheDocument();
      await act(async () => finish(CUES));
      expect(showNotification).toHaveBeenCalledWith('Transcribed 1 caption onto the Captions track.', 'success');
      expect(captionClips()).toHaveLength(1);
    });
  });

  it('names the files a folder lacks, and starts nothing', async () => {
    const user = userEvent.setup();
    noRecognition();
    const { showNotification } = renderControl();
    await chooseFolder(user, modelFolder().filter((f) => f.name !== 'vocab.json'));
    expect(showNotification).toHaveBeenCalledWith(expect.stringMatching(/^The folder does not have vocab\.json\./), 'error');
    expect(loadSpeechModel).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Speech model…' })).toBeEnabled();
  });

  it('says why a model could not be used, and stays as it was', async () => {
    const user = userEvent.setup();
    noRecognition();
    loadSpeechModel.mockRejectedValue(new Error('decoder_model_merged_quantized.onnx is not the documented file.'));
    const { showNotification } = renderControl();
    await chooseFolder(user);
    await waitFor(() =>
      expect(showNotification).toHaveBeenCalledWith(
        'The speech model could not be used. decoder_model_merged_quantized.onnx is not the documented file.',
        'error'
      )
    );
    expect(screen.getByRole('button', { name: 'Speech model…' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Transcribe to captions' })).not.toBeInTheDocument();
  });

  it('ignores an empty folder choice', async () => {
    const user = userEvent.setup();
    noRecognition();
    renderControl();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    await user.click(screen.getByRole('button', { name: 'Speech model…' }));
    click.mockRestore();
    act(() => {
      folderInput().dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(loadSpeechModel).not.toHaveBeenCalled();
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(0);
  });

  it('uses the folder picker, read-only, where the page may open it', async () => {
    const user = userEvent.setup();
    noRecognition();
    loadSpeechModel.mockResolvedValue(fakeEngine());
    const files = modelFolder();
    const picker = vi.fn(async () => ({
      kind: 'directory' as const,
      name: 'whisper-base',
      async *values() {
        for (const file of files) yield { kind: 'file' as const, name: file.name, getFile: async () => file };
      },
    }));
    (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = picker;
    renderControl();
    const click = vi.spyOn(HTMLInputElement.prototype, 'click');
    await user.click(screen.getByRole('button', { name: 'Speech model…' }));
    expect(picker).toHaveBeenCalledWith({ mode: 'read' });
    expect(click).not.toHaveBeenCalled();
    expect(document.querySelectorAll('input[type="file"]')).toHaveLength(0);
    await screen.findByRole('button', { name: 'Forget speech model' });
  });

  it('does nothing when the folder picker is cancelled, and says so when it fails', async () => {
    const user = userEvent.setup();
    noRecognition();
    const w = window as unknown as { showDirectoryPicker: unknown };
    w.showDirectoryPicker = vi.fn(async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    const { showNotification } = renderControl();
    await user.click(screen.getByRole('button', { name: 'Speech model…' }));
    expect(showNotification).not.toHaveBeenCalled();
    w.showDirectoryPicker = vi.fn(async () => {
      throw new DOMException('Not allowed', 'NotAllowedError');
    });
    await user.click(screen.getByRole('button', { name: 'Speech model…' }));
    expect(showNotification).toHaveBeenCalledWith('Could not open the folder: Not allowed', 'error');
    expect(loadSpeechModel).not.toHaveBeenCalled();
  });

  it('forgets the model: the worker stops, and the browser has nothing to transcribe with again', async () => {
    const user = userEvent.setup();
    noRecognition();
    const engine = fakeEngine();
    loadSpeechModel.mockResolvedValue(engine);
    const { showNotification } = renderControl();
    await chooseFolder(user);
    await user.click(await screen.findByRole('button', { name: 'Forget speech model' }));
    expect(engine.dispose).toHaveBeenCalledTimes(1);
    expect(showNotification).toHaveBeenLastCalledWith('Stopped using Whisper base.', 'info');
    expect(screen.queryByRole('button', { name: 'Transcribe to captions' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Speech model…' })).toBeEnabled();
  });

  it('a second folder replaces the first model', async () => {
    const user = userEvent.setup();
    noRecognition();
    const first = fakeEngine();
    loadSpeechModel.mockResolvedValueOnce(first);
    renderControl();
    await chooseFolder(user);
    await user.click(await screen.findByRole('button', { name: 'Forget speech model' }));
    loadSpeechModel.mockResolvedValueOnce(fakeEngine());
    await chooseFolder(user);
    await screen.findByRole('button', { name: 'Forget speech model' });
    expect(first.dispose).toHaveBeenCalledTimes(1);
  });

  it('stops the model when the editor goes, even one still loading', async () => {
    const user = userEvent.setup();
    noRecognition();
    const engine = fakeEngine();
    loadSpeechModel.mockResolvedValue(engine);
    const { unmount } = renderControl();
    await chooseFolder(user);
    await screen.findByRole('button', { name: 'Forget speech model' });
    unmount();
    expect(engine.dispose).toHaveBeenCalledTimes(1);

    let finish: (engine: SpeechModelEngine) => void = () => {};
    loadSpeechModel.mockImplementation(() => new Promise((resolve) => (finish = resolve)));
    const late = fakeEngine();
    const second = renderControl();
    await chooseFolder(user);
    second.unmount();
    await act(async () => finish(late));
    expect(late.dispose).toHaveBeenCalledTimes(1);
  });

  it('keeps the browser’s transcription and adds Speech model… where the browser has it (nothing else changes)', async () => {
    installRecognition();
    renderControl();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Transcribe to captions', 'Speech model…']);
    expect(screen.getByRole('button', { name: 'Transcribe to captions' })).toHaveAttribute(
      'title',
      "Make captions from the timeline's sound with your browser's on-device speech recognition (English (United States))"
    );
    expect(loadSpeechModel).not.toHaveBeenCalled();
  });
});

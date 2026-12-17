import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  chooseModelFolder,
  filesFromDirectory,
  filesFromInput,
  matchModelFiles,
  mayPickModelFolder,
  openFolderInput,
  FOLDER_INPUT_LABEL,
  type DirectoryLike,
  type PickedFile,
} from './folder';
import { SPEECH_MODEL, type SpeechModelFile } from './manifest';

const FILES: SpeechModelFile[] = [
  { role: 'config', name: 'config.json', url: 'u1', bytes: 3, sha256: 'a' },
  { role: 'encoder', name: 'encoder_model_quantized.onnx', url: 'u2', bytes: 5, sha256: 'b' },
];

/** A File whose `size` says `bytes` without holding them. */
function sized(name: string, bytes: number, relative = ''): File {
  const file = new File([], name);
  Object.defineProperty(file, 'size', { value: bytes });
  if (relative) Object.defineProperty(file, 'webkitRelativePath', { value: relative });
  return file;
}

const picked = (path: string, bytes: number): PickedFile => ({ path, file: sized(path.split('/').pop() as string, bytes) });

describe('matchModelFiles', () => {
  it('finds each file by name anywhere in the folder', () => {
    const config = picked('model/config.json', 3);
    const encoder = picked('model/onnx/encoder_model_quantized.onnx', 5);
    const result = matchModelFiles([picked('model/README.md', 1), config, encoder], FILES);
    expect(result).toEqual({ config: config.file, encoder: encoder.file });
  });

  it('takes the copy of the documented size where two share a name', () => {
    const right = picked('b/config.json', 3);
    expect(matchModelFiles([picked('a/config.json', 9), right, picked('encoder_model_quantized.onnx', 5)], FILES).config).toBe(right.file);
  });

  it('names every missing file', () => {
    expect(() => matchModelFiles([picked('x/other.bin', 3)], FILES)).toThrow(
      /does not have config\.json, encoder_model_quantized\.onnx\. It needs the 2 files/
    );
  });

  it('names a file of the wrong size, with both sizes', () => {
    expect(() => matchModelFiles([picked('config.json', 3), picked('m/encoder_model_quantized.onnx', 2_500_000)], FILES)).toThrow(
      'm/encoder_model_quantized.onnx is 2.5 MB; the expected encoder_model_quantized.onnx is 5 bytes.'
    );
    try {
      matchModelFiles([picked('config.json', 4), picked('encoder_model_quantized.onnx', 5)], FILES);
    } catch (error) {
      expect(error).toMatchObject({ code: 'wrong-file' });
    }
  });

  it("checks Whisper base's six files by default", () => {
    const all = SPEECH_MODEL.files.map((f) => picked(f.name, f.bytes));
    expect(Object.keys(matchModelFiles(all)).sort()).toEqual(['config', 'decoder', 'encoder', 'generation', 'runtime', 'vocab']);
  });
});

describe('filesFromInput', () => {
  it('keeps the path inside the folder, or the bare name', () => {
    const a = sized('config.json', 1, 'model/config.json');
    const b = sized('vocab.json', 1);
    expect(filesFromInput([a, b])).toEqual([
      { path: 'model/config.json', file: a },
      { path: 'vocab.json', file: b },
    ]);
  });
});

describe('openFolderInput', () => {
  const inputs = () => document.querySelectorAll<HTMLInputElement>('input[type="file"]');
  afterEach(() => {
    vi.restoreAllMocks();
    for (const input of inputs()) input.remove();
  });

  /** Hand `files` to the input as the browser does after a choice. */
  function choose(input: HTMLInputElement, files: File[]) {
    Object.defineProperty(input, 'files', { value: files, configurable: true });
    input.dispatchEvent(new Event('change'));
  }

  it('adds a hidden whole-folder input only while choosing, clicks it, and removes it after the choice', () => {
    const click = vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const onPicked = vi.fn();
    expect(inputs()).toHaveLength(0);
    openFolderInput(onPicked);
    const [input] = inputs();
    expect(inputs()).toHaveLength(1);
    expect(click).toHaveBeenCalledTimes(1);
    expect(input).toHaveAttribute('webkitdirectory');
    expect(input.multiple).toBe(true);
    expect(input.hidden).toBe(true);
    expect(input).toHaveAttribute('aria-label', FOLDER_INPUT_LABEL);
    const a = sized('config.json', 1, 'whisper-base/config.json');
    choose(input, [a]);
    expect(onPicked).toHaveBeenCalledWith([{ path: 'whisper-base/config.json', file: a }]);
    expect(inputs()).toHaveLength(0);
  });

  it('removes the input when the chooser is cancelled or the folder is empty, and reports nothing', () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    const onPicked = vi.fn();
    openFolderInput(onPicked);
    inputs()[0].dispatchEvent(new Event('cancel'));
    expect(inputs()).toHaveLength(0);
    openFolderInput(onPicked);
    choose(inputs()[0], []);
    expect(inputs()).toHaveLength(0);
    expect(onPicked).not.toHaveBeenCalled();
  });

  it('replaces an input left by a chooser that never answered, so the page never holds two', () => {
    vi.spyOn(HTMLInputElement.prototype, 'click').mockImplementation(() => {});
    openFolderInput(vi.fn());
    openFolderInput(vi.fn());
    expect(inputs()).toHaveLength(1);
  });
});

/** A directory handle over named files and sub-directories. */
function dir(name: string, entries: (DirectoryLike | string)[]): DirectoryLike {
  return {
    kind: 'directory',
    name,
    async *values() {
      for (const e of entries) {
        if (typeof e === 'string') yield { kind: 'file' as const, name: e, getFile: async () => sized(e, 1) };
        else yield e;
      }
    },
  };
}

describe('filesFromDirectory', () => {
  it('collects only model files, two folders down at most', async () => {
    const root = dir('model', [
      'config.json',
      'notes.txt',
      dir('onnx', ['encoder_model_quantized.onnx', dir('deeper', ['vocab.json', dir('too-deep', ['generation_config.json'])])]),
    ]);
    const found = await filesFromDirectory(root);
    expect(found.map((f) => f.path)).toEqual(['config.json', 'onnx/encoder_model_quantized.onnx', 'onnx/deeper/vocab.json']);
  });
});

describe('chooseModelFolder', () => {
  const w = window as unknown as { showDirectoryPicker?: unknown };
  afterEach(() => {
    delete w.showDirectoryPicker;
  });

  it('uses the folder picker read-only where the page may open it', async () => {
    expect(mayPickModelFolder()).toBe(false);
    const pick = vi.fn(async () => dir('m', ['config.json']));
    w.showDirectoryPicker = pick;
    expect(mayPickModelFolder()).toBe(true);
    expect((await chooseModelFolder())?.map((f) => f.path)).toEqual(['config.json']);
    expect(pick).toHaveBeenCalledWith({ mode: 'read' });
  });

  it('answers null when the user cancels, and passes other errors on', async () => {
    w.showDirectoryPicker = vi.fn(async () => {
      throw new DOMException('cancelled', 'AbortError');
    });
    expect(await chooseModelFolder()).toBeNull();
    w.showDirectoryPicker = vi.fn(async () => {
      throw new DOMException('denied', 'SecurityError');
    });
    await expect(chooseModelFolder()).rejects.toThrow('denied');
  });
});

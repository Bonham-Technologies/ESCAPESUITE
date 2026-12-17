/**
 * Finding the speech model's files in the folder the user picked
 * (ESCSUITE-607). Two ways in: the File System Access folder picker where the
 * browser has it and the page may open it (Chromium, top-level or
 * same-origin), and `<input type=file webkitdirectory>` everywhere else
 * (Firefox, Safari). Files are matched by name anywhere in the folder, and by
 * size here; their SHA-256 is checked in the worker, on the very bytes the
 * runtime is given.
 */
import { mayPickFolder } from '../saveFile';
import { SpeechModelError } from './speechModelError';
import { SPEECH_MODEL, type SpeechModelFile, type SpeechModelFiles } from './manifest';

/** A file found in the picked folder, with its path inside it (for messages). */
export interface PickedFile {
  path: string;
  file: File;
}

const baseName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
const wanted = new Set(SPEECH_MODEL.files.map((f) => f.name));

/** The files an `<input webkitdirectory>` handed over. */
export function filesFromInput(list: ArrayLike<File>): PickedFile[] {
  return Array.from(list, (file) => ({ path: file.webkitRelativePath || file.name, file }));
}

/** The parts of a `FileSystemDirectoryHandle` this module reads. */
export interface DirectoryLike {
  readonly kind: 'directory';
  readonly name: string;
  values(): AsyncIterable<DirectoryLike | { readonly kind: 'file'; readonly name: string; getFile(): Promise<File> }>;
}

/** The model's files in a picked directory and the folders below it, `depth` levels down. */
export async function filesFromDirectory(directory: DirectoryLike, depth = 2, prefix = ''): Promise<PickedFile[]> {
  const found: PickedFile[] = [];
  for await (const entry of directory.values()) {
    const path = `${prefix}${entry.name}`;
    if (entry.kind === 'file') {
      if (wanted.has(entry.name)) found.push({ path, file: await entry.getFile() });
    } else if (depth > 0) {
      found.push(...(await filesFromDirectory(entry, depth - 1, `${path}/`)));
    }
  }
  return found;
}

/** True when the folder picker can be used here; otherwise the `<input>` route. */
export function mayPickModelFolder(): boolean {
  return mayPickFolder();
}

/** Ask for the folder with the File System Access picker. Null when the user cancels. */
export async function chooseModelFolder(): Promise<PickedFile[] | null> {
  const w = window as unknown as { showDirectoryPicker(options: { mode: 'read' }): Promise<DirectoryLike> };
  let directory: DirectoryLike;
  try {
    directory = await w.showDirectoryPicker({ mode: 'read' });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    throw error;
  }
  return filesFromDirectory(directory);
}

/** The accessible name of the folder input `openFolderInput` adds. */
export const FOLDER_INPUT_LABEL = 'Speech model folder';
const FOLDER_INPUT_MARK = 'data-speech-model-folder';

/**
 * Ask for the folder with a hidden `<input type="file" webkitdirectory>`, the
 * route Firefox, Safari and a frame that may not open pickers take. The input
 * is in the page only while the chooser is open: it is added, clicked, and
 * removed once the browser answers (a choice, or `cancel`), so the editor
 * never holds a second file input beside its media import. An input left by a
 * chooser that never answered is replaced, not added to. `onPicked` gets the
 * folder's files; an empty choice or a cancel reports nothing.
 */
export function openFolderInput(onPicked: (files: PickedFile[]) => void): void {
  for (const stale of document.querySelectorAll(`input[${FOLDER_INPUT_MARK}]`)) stale.remove();
  const input = document.createElement('input');
  input.type = 'file';
  input.multiple = true;
  input.hidden = true;
  input.tabIndex = -1;
  input.setAttribute('webkitdirectory', '');
  input.setAttribute('aria-label', FOLDER_INPUT_LABEL);
  input.setAttribute(FOLDER_INPUT_MARK, '');
  input.addEventListener('change', () => {
    const picked = filesFromInput(input.files ?? []);
    input.remove();
    if (picked.length > 0) onPicked(picked);
  });
  input.addEventListener('cancel', () => input.remove());
  document.body.append(input);
  input.click();
}

const sizeOf = (bytes: number) =>
  bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${bytes.toLocaleString('en-US')} bytes`;

/**
 * Pick each model file out of what the folder holds: by name, and of the
 * documented size where several share a name. Throws `missing-files` naming
 * every file not there, or `wrong-file` for one of the wrong size.
 */
export function matchModelFiles(
  picked: readonly PickedFile[],
  files: readonly SpeechModelFile[] = SPEECH_MODEL.files
): SpeechModelFiles<File> {
  const missing = files.filter((f) => !picked.some((p) => baseName(p.path) === f.name));
  if (missing.length > 0) {
    throw new SpeechModelError(
      'missing-files',
      `The folder does not have ${missing.map((f) => f.name).join(', ')}. ` +
        `It needs the ${files.length} files listed in the offline guide.`
    );
  }
  const matched = {} as SpeechModelFiles<File>;
  for (const f of files) {
    const candidates = picked.filter((p) => baseName(p.path) === f.name);
    const right = candidates.find((p) => p.file.size === f.bytes);
    if (!right) {
      throw new SpeechModelError(
        'wrong-file',
        `${candidates[0].path} is ${sizeOf(candidates[0].file.size)}; the expected ${f.name} is ${sizeOf(f.bytes)}. ` +
          'It may be another version of the file: get the one listed in the offline guide.'
      );
    }
    matched[f.role] = right.file;
  }
  return matched;
}

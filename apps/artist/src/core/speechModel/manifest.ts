/**
 * The speech model the folder must hold (ESCSUITE-607): each file's name,
 * size and SHA-256, from manifest.json. The app never downloads these; the
 * `url` is where the user (or CI's fixture script) gets each one. The same
 * table is in docs/user/offline.md and on the hub's limitations page, and
 * scripts/speech-model-docs.test.mjs keeps them equal.
 */
import manifest from './manifest.json';

export type SpeechModelRole = 'config' | 'generation' | 'vocab' | 'encoder' | 'decoder' | 'runtime';

export interface SpeechModelFile {
  role: SpeechModelRole;
  name: string;
  url: string;
  bytes: number;
  sha256: string;
}

export interface SpeechModelManifest {
  id: string;
  name: string;
  source: {
    model: string;
    revision: string;
    page: string;
    runtimePackage: string;
    runtimeVersion: string;
  };
  files: SpeechModelFile[];
}

export const SPEECH_MODEL = manifest as SpeechModelManifest;

/** The model's files by role. */
export type SpeechModelFiles<T> = Record<SpeechModelRole, T>;

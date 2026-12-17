/**
 * Messages between the page and the speech worker (ESCSUITE-607).
 * Types only.
 */
import type { SpeechModelFiles } from './manifest';
import type { SpeechModelErrorCode } from './speechModelError';
import type { TimedSegment } from './whisperLongForm';

export type ToSpeechWorker =
  /** Read, check and start the model from the picked files. */
  | { type: 'load'; files: SpeechModelFiles<Blob> }
  /** Transcribe 16 kHz mono samples in a BCP 47 language. */
  | { type: 'transcribe'; id: number; samples: Float32Array; language: string }
  /** Stop transcription `id` after its current step. */
  | { type: 'cancel'; id: number };

export type FromSpeechWorker =
  | { type: 'load-progress'; step: 'checking'; file: string; index: number; count: number }
  | { type: 'load-progress'; step: 'starting' }
  | { type: 'loaded'; name: string }
  | { type: 'load-error'; code: SpeechModelErrorCode; message: string }
  | { type: 'progress'; id: number; done: number; total: number }
  | { type: 'segment'; id: number; segment: TimedSegment }
  | { type: 'done'; id: number; stopped: boolean }
  | { type: 'error'; id: number; code: SpeechModelErrorCode; message: string };

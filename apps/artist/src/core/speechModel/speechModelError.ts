/**
 * Errors from the speech-model engine (ESCSUITE-607). The message is the
 * sentence the Transcribe control shows; `code` is for tests and analytics-free
 * branching.
 */
export type SpeechModelErrorCode =
  | 'missing-files'
  | 'wrong-file'
  | 'bad-config'
  | 'unsupported-language'
  | 'runtime-failed'
  | 'model-failed';

export class SpeechModelError extends Error {
  readonly code: SpeechModelErrorCode;
  constructor(code: SpeechModelErrorCode, message: string) {
    super(message);
    this.name = 'SpeechModelError';
    this.code = code;
  }
}

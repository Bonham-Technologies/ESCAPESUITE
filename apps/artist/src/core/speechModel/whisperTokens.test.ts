import { describe, expect, it } from 'vitest';
import { createDetokenizer, unicodeToBytes } from './whisperTokens';

describe('whisperTokens', () => {
  it('maps all 256 bytes to distinct printable characters, as GPT-2 does', () => {
    const table = unicodeToBytes();
    expect(table.size).toBe(256);
    expect(new Set(table.values()).size).toBe(256);
    expect(table.get('A')).toBe(65);
    // A space is written as Ġ (U+0120), a newline as Ċ (U+010A).
    expect(table.get('Ġ')).toBe(32);
    expect(table.get('Ċ')).toBe(10);
  });

  it('decodes ids to text, multi-byte UTF-8 included, and leaves special ids out', () => {
    // "é" is the bytes C3 A9, written as Ã and ©.
    const vocab = { 'ĠAnd': 1, 'Ġso': 2, 'Ġcaf': 3, 'Ã©': 4, '.': 5 };
    const decode = createDetokenizer(vocab, 100);
    expect(decode([1, 2, 3, 4, 5])).toBe(' And so café.');
    expect(decode([1, 100, 150, 2])).toBe(' And so');
    // An id the vocabulary lacks is skipped; a broken byte sequence becomes U+FFFD.
    expect(decode([1, 42])).toBe(' And');
    expect(createDetokenizer({ 'Ã': 1 }, 100)([1])).toBe('�');
    // A character outside the byte table is dropped.
    expect(createDetokenizer({ 'a一': 1 }, 100)([1])).toBe('a');
  });
});

// Whisper's text tokens back to text (ESCSUITE-607).
//
// Whisper's tokenizer is GPT-2's byte-level BPE: every byte is written as one
// printable character (`bytes_to_unicode`), and `vocab.json` maps each token's
// characters to its id. Decoding is the reverse: look each id up, join the
// characters, map them back to bytes and read those as UTF-8. Ids at or past
// the end-of-text token are special (language, task, timestamps) and are
// never text.

/** GPT-2's byte-to-character table, reversed: the byte each printable character stands for. */
export function unicodeToBytes(): Map<string, number> {
  const bytes: number[] = [];
  for (let b = '!'.charCodeAt(0); b <= '~'.charCodeAt(0); b++) bytes.push(b);
  for (let b = '¡'.charCodeAt(0); b <= '¬'.charCodeAt(0); b++) bytes.push(b);
  for (let b = '®'.charCodeAt(0); b <= 'ÿ'.charCodeAt(0); b++) bytes.push(b);
  const chars = [...bytes];
  let extra = 0;
  for (let b = 0; b < 256; b++) {
    if (!bytes.includes(b)) {
      bytes.push(b);
      chars.push(256 + extra);
      extra++;
    }
  }
  return new Map(bytes.map((b, i) => [String.fromCharCode(chars[i]), b]));
}

/**
 * A decoder for `vocab` (`vocab.json`: token text to id). Ids at or above
 * `firstSpecialId` (the end-of-text token) and ids `vocab` does not have are
 * left out. Bytes that are not valid UTF-8 become U+FFFD.
 */
export function createDetokenizer(vocab: Record<string, number>, firstSpecialId: number): (ids: readonly number[]) => string {
  const byId = new Map<number, string>();
  for (const [token, id] of Object.entries(vocab)) byId.set(id, token);
  const toByte = unicodeToBytes();
  const decoder = new TextDecoder('utf-8');
  return (ids) => {
    const out: number[] = [];
    for (const id of ids) {
      if (id >= firstSpecialId) continue;
      const token = byId.get(id);
      if (token === undefined) continue;
      for (const ch of token) {
        const b = toByte.get(ch);
        if (b !== undefined) out.push(b);
      }
    }
    return decoder.decode(new Uint8Array(out));
  };
}

/**
 * 16-bit PCM WAV, read and written without dependencies (ESCSUITE-615).
 *
 * The captions bake-off's clips are 16 kHz, mono, 16-bit little-endian PCM in a
 * plain 44-byte RIFF header: what ARTIST's speech mix hands a recogniser, and
 * what every candidate runtime reads. `readWav` refuses anything else, so a
 * clip that drifted from the format fails loudly instead of being resampled.
 */

export const SAMPLE_RATE = 16000

/** A 16-bit mono PCM WAV of `samples` (Int16Array) at `sampleRate`. */
export function encodeWav(samples, sampleRate = SAMPLE_RATE) {
  const data = Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength)
  const header = Buffer.alloc(44)
  header.write('RIFF', 0, 'ascii')
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8, 'ascii')
  header.write('fmt ', 12, 'ascii')
  header.writeUInt32LE(16, 16) // fmt chunk size
  header.writeUInt16LE(1, 20) // PCM
  header.writeUInt16LE(1, 22) // mono
  header.writeUInt32LE(sampleRate, 24)
  header.writeUInt32LE(sampleRate * 2, 28) // byte rate
  header.writeUInt16LE(2, 32) // block align
  header.writeUInt16LE(16, 34) // bits per sample
  header.write('data', 36, 'ascii')
  header.writeUInt32LE(data.length, 40)
  return Buffer.concat([header, data])
}

/**
 * Parse a 16-bit mono PCM WAV. Returns `{ sampleRate, samples }` with samples
 * as an Int16Array. Throws on any other format.
 */
export function decodeWav(buffer) {
  const b = Buffer.from(buffer.buffer ?? buffer, buffer.byteOffset ?? 0, buffer.byteLength)
  if (b.length < 12 || b.toString('ascii', 0, 4) !== 'RIFF' || b.toString('ascii', 8, 12) !== 'WAVE') {
    throw new Error('not a RIFF/WAVE file')
  }
  let offset = 12
  let fmt = null
  while (offset + 8 <= b.length) {
    const id = b.toString('ascii', offset, offset + 4)
    const size = b.readUInt32LE(offset + 4)
    const body = offset + 8
    if (id === 'fmt ') {
      fmt = {
        format: b.readUInt16LE(body),
        channels: b.readUInt16LE(body + 2),
        sampleRate: b.readUInt32LE(body + 4),
        bits: b.readUInt16LE(body + 14),
      }
    } else if (id === 'data') {
      if (!fmt) throw new Error('data chunk before fmt chunk')
      if (fmt.format !== 1 || fmt.channels !== 1 || fmt.bits !== 16) {
        throw new Error(`expected 16-bit mono PCM, got format ${fmt.format}, ${fmt.channels} channel(s), ${fmt.bits} bits`)
      }
      if (body + size > b.length) throw new Error('data chunk runs past the end of the file')
      const copy = new Int16Array(size / 2)
      for (let i = 0; i < copy.length; i++) copy[i] = b.readInt16LE(body + i * 2)
      return { sampleRate: fmt.sampleRate, samples: copy }
    }
    offset = body + size + (size % 2)
  }
  throw new Error('no data chunk')
}

/** Int16 PCM to floats in [-1, 1). */
export function toFloat32(samples) {
  const out = new Float32Array(samples.length)
  for (let i = 0; i < samples.length; i++) out[i] = samples[i] / 32768
  return out
}

/** Floats to Int16 PCM, rounded and clipped. */
export function toInt16(samples) {
  const out = new Int16Array(samples.length)
  for (let i = 0; i < samples.length; i++) {
    const v = Math.round(samples[i] * 32768)
    out[i] = v > 32767 ? 32767 : v < -32768 ? -32768 : v
  }
  return out
}

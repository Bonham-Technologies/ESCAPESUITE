import { describe, expect, it } from 'vitest'
import { BlobSource, Input, OGG } from 'mediabunny'
import { containerTracks } from './containerTracks'

// Minimal single-packet pages for the demuxer's header reader. No payload
// decoding or checksums. A second logical stream can be invisible to it.
function page(serial: number, sequence: number, packet: string) {
  const bytes = new Uint8Array(28 + packet.length)
  bytes.set([79, 103, 103, 83, 0, sequence === 0 ? 2 : 0])
  bytes[14] = serial
  bytes[18] = sequence
  bytes.set([1, packet.length], 26)
  bytes.set(Array.from(packet, c => c.charCodeAt(0)), 28)
  return bytes
}

const opus = page(1, 0, 'OpusHead\x01\x01' + '\0'.repeat(9))
const tags = page(1, 1, 'OpusTags' + '\0'.repeat(8))
const theora = page(2, 0, '\x80theora' + '\0'.repeat(35))

describe('containerTracks (ESCSUITE-695)', () => {
  it('recognises the headers of an Ogg recording', async () => {
    expect(await containerTracks(new Blob([opus, tags]))).toBe('audio')
  })

  it.each([[opus, theora], [theora, opus]])('rejects Ogg with an unreported stream in either order (%#)', async (a, b) => {
    const blob = new Blob([a, b, tags])
    const input = new Input({ source: new BlobSource(blob), formats: [OGG] })
    try {
      expect((await input.getTracks()).map(track => track.type)).toEqual(['audio'])
    } finally {
      input.dispose()
    }
    expect(await containerTracks(blob)).toBe('unknown')
  })

  it('does not infer sound alone from an unknown or truncated container', async () => {
    expect(await containerTracks(new Blob(['broken']))).toBe('unknown')
    expect(await containerTracks(new Blob([opus]))).toBe('unknown')
  })
})

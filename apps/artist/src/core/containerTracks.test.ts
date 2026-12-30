import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { BlobSource, Input, MATROSKA, MP3, MP4, OGG, WEBM, type InputFormat } from 'mediabunny'
import { buildWebm } from '../test/fixtures/webmFixture'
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

function fixture(name: string) {
  return readFileSync(fileURLToPath(new URL('../../../e2e/fixtures/av/' + name, import.meta.url)))
}

// Prove that the real demuxer reports only sound before testing the guard.
async function expectDroppedPictureRefused(blob: Blob, formats: InputFormat[]) {
  const input = new Input({ source: new BlobSource(blob), formats })
  try {
    expect((await input.getTracks()).map(track => track.type)).toEqual(['audio'])
  } finally {
    input.dispose()
  }
  expect(await containerTracks(blob)).toBe('requires-picture')
}

const id3 = new Uint8Array([73, 68, 51, 4, 0, 0, 0, 0, 0, 0])
const pack = new Uint8Array([0, 0, 1, 0xba])

describe('containerTracks (ESCSUITE-695)', () => {
  it.each([
    ['MP3', [0xff, 0xfb, 0x90, 0x64], 417],
    ['ADTS', [0xff, 0xf1, 0x50, 0x80, 0x02, 0x1f, 0xfc], 16],
  ] as const)('requires %s frame sync at the start or after the ID3 tags', async (_, header, size) => {
    const frames = new Uint8Array(size * 4)
    for (let i = 0; i < 4; i++) frames.set(header, size * i)
    expect(await containerTracks(new Blob([frames]))).toBe('audio')
    expect(await containerTracks(new Blob([id3, id3, frames]))).toBe('audio')
    expect(await containerTracks(new Blob([id3, pack, frames]))).not.toBe('audio')
    expect(await containerTracks(new Blob(['junk', frames]))).not.toBe('audio')
  })

  it.each([false, true])('refuses an MPEG movie even when only MP2 is listed (ID3 %s)', async tagged => {
    const blob = new Blob([...(tagged ? [id3] : []), new Uint8Array(fixture('program.mpg'))])
    await expectDroppedPictureRefused(blob, [MP3])
  })

  it.each(['matroska', 'webm'] as const)('detects a dropped compressed %s picture', async compressedVideo => {
    const bytes = buildWebm({ audio: true, unknownSizes: true, compressedVideo })
    const blob = new Blob([new Uint8Array(bytes)])
    await expectDroppedPictureRefused(blob, [WEBM, MATROSKA])
  })

  it('allows a single declared MP4 sound track', async () => {
    const bytes = fixture('unsupported-picture.mp4')
    const trak = bytes.indexOf('trak')
    expect(trak).toBeGreaterThan(0)
    bytes.write('free', trak)
    expect(await containerTracks(new Blob([new Uint8Array(bytes)]))).toBe('audio')
  })

  // ESCSUITE-720: a podcast's chapter titles are a text track. The demuxer
  // lists only its sound, and nothing in it is a picture.
  it.each(['text', 'sbtl', 'subt', 'meta', 'tmcd'])('allows an MP4 sound track beside a %s track', async handler => {
    const bytes = fixture('unsupported-picture.mp4')
    const vide = bytes.indexOf('vide')
    expect(vide).toBeGreaterThan(0)
    bytes.write(handler, vide)
    expect(await containerTracks(new Blob([new Uint8Array(bytes)]))).toBe('audio')
  })

  it('requires a picture for an MP4 track of a kind it does not know', async () => {
    const bytes = fixture('unsupported-picture.mp4')
    bytes.write('auxv', bytes.indexOf('vide'))
    expect(await containerTracks(new Blob([new Uint8Array(bytes)]))).toBe('requires-picture')
  })

  it('requires a picture for an MP4 track that names no kind', async () => {
    const bytes = fixture('unsupported-picture.mp4')
    bytes.write('free', bytes.indexOf('hdlr'))
    expect(await containerTracks(new Blob([new Uint8Array(bytes)]))).toBe('requires-picture')
  })

  it('retains an MP4 picture whose damaged sample description hid the video track', async () => {
    const bytes = fixture('unsupported-picture.mp4')
    const stsd = bytes.indexOf('stsd')
    expect(stsd).toBeGreaterThan(0)
    bytes.writeUInt32BE(0, stsd + 8)
    const blob = new Blob([new Uint8Array(bytes)])
    await expectDroppedPictureRefused(blob, [MP4])
  })

  it('recognises the headers of an Ogg recording', async () => {
    expect(await containerTracks(new Blob([opus, tags]))).toBe('audio')
  })

  it.each([[opus, theora], [theora, opus]])('rejects Ogg with an unreported stream in either order (%#)', async (a, b) => {
    const blob = new Blob([a, b, tags])
    await expectDroppedPictureRefused(blob, [OGG])
  })

  // ESCSUITE-720: Firefox types every .ogg as video/ogg, and the demuxer lists
  // neither FLAC, Speex nor the Skeleton stream some encoders write first.
  const flac = page(3, 0, '\x7fFLAC\x01\0' + '\0'.repeat(42))
  const speex = page(3, 0, 'Speex   ' + '\0'.repeat(72))
  const skeleton = page(4, 0, 'fishead\0' + '\0'.repeat(56))
  const data = page(3, 1, 'data')

  it.each([
    ['FLAC', [flac, data]],
    ['Speex', [speex, data]],
    ['Opus beside a Skeleton', [skeleton, opus, tags]],
  ])('recognises Ogg %s as sound', async (_, pages) => {
    expect(await containerTracks(new Blob(pages))).toBe('audio')
  })

  it.each([
    ['FLAC beside Theora', [flac, theora, data]],
    ['Theora alone', [theora, data]],
    ['a Skeleton alone', [skeleton, data]],
  ])('requires a picture for Ogg %s', async (_, pages) => {
    expect(await containerTracks(new Blob(pages))).toBe('requires-picture')
  })

  // The picture track's TrackType is rewritten: 17 is a subtitle, 18 a button.
  it.each([[17, 'audio'], [18, 'requires-picture']] as const)(
    'reads a WebM sound track beside a track of type %i as %s', async (type, expected) => {
      const bytes = Buffer.from(buildWebm({ audio: true }))
      const at = bytes.indexOf(Buffer.from([0x83, 0x81, 0x01]))
      expect(at).toBeGreaterThan(0)
      bytes[at + 2] = type
      expect(await containerTracks(new Blob([new Uint8Array(bytes)]))).toBe(expected)
    })

  it('does not infer sound alone from an unknown or truncated container', async () => {
    expect(await containerTracks(new Blob(['broken']))).toBe('unknown')
    // An identified Ogg with no complete track must not take the image fallback.
    expect(await containerTracks(new Blob([opus]))).toBe('requires-picture')
  })
})

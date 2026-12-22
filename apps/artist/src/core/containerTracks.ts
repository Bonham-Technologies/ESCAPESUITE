import {
  ADTS, BlobSource, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, WAVE, WEBM,
} from 'mediabunny';

// Mediabunny lists only the Opus and Vorbis streams of an Ogg. An unlisted
// stream can be Theora video. Each logical stream starts with one BOS page,
// all together before the first data page. Compare that count with the tracks
// the demuxer identified, reading only the page headers and lacing tables.
async function allOggStreamsIdentified(blob: Blob, count: number): Promise<boolean> {
  let offset = 0;
  for (let stream = 0; stream <= count; stream++) {
    const header = new Uint8Array(await blob.slice(offset, offset + 27 + 255).arrayBuffer());
    if (header.length < 27 || String.fromCharCode(...header.subarray(0, 4)) !== 'OggS') return false;
    if (!(header[5] & 2)) return stream === count;
    const segments = header[26];
    if (header.length < 27 + segments) return false;
    offset += 27 + segments;
    for (let i = 0; i < segments; i++) offset += header[27 + i];
  }
  return false;
}

/**
 * Inspect headers only after a failed video load, including a 0×0 element.
 * Even a track with an unknown codec requires a picture. Unidentified bytes
 * can still be an image from a project that predates mediaType (ESCSUITE-695).
 */
export async function containerTracks(blob: Blob): Promise<'audio' | 'video' | 'unknown'> {
  try {
    const input = new Input({
      source: new BlobSource(blob),
      formats: [WEBM, MATROSKA, MP4, QTFF, MP3, WAVE, FLAC, ADTS, OGG],
    });
    try {
      const tracks = await input.getTracks();
      if (tracks.some(track => track.isVideoTrack())) return 'video';
      if (!tracks.length || !tracks.every(track => track.isAudioTrack())) return 'unknown';
      if (await input.getFormat() === OGG && !await allOggStreamsIdentified(blob, tracks.length)) return 'unknown';
      return 'audio';
    } finally {
      input.dispose();
    }
  } catch {
    return 'unknown';
  }
}

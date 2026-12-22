import {
  ADTS, BlobSource, FLAC, Input, MATROSKA, MP3, MP4, OGG, QTFF, WAVE, WEBM,
} from 'mediabunny';
import { onlyAudioTracksInWebm } from './webmDeltaFrameCues';

type TrackResult = 'audio' | 'requires-picture' | 'unknown';

// MP3 and ADTS probes scan for a frame inside the first few KiB. That can
// find the soundtrack inside an MPEG program stream. Insist on a frame at
// byte zero or immediately after complete ID3v2 tags, never just a tag.
async function elementaryAudio(blob: Blob, adts: boolean): Promise<TrackResult> {
  let offset = 0;
  for (let tags = 0; tags <= 8; tags++) {
    const h = new Uint8Array(await blob.slice(offset, offset + 10).arrayBuffer());
    if (h.length < 4) break;
    if (h[0] === 0 && h[1] === 0 && h[2] === 1 && h[3] === 0xba) return 'requires-picture';
    if (h[0] === 0xff) {
      const sync = adts ? (h[1] & 0xf6) === 0xf0
        : (h[1] & 0xe0) === 0xe0 && (h[1] & 0x18) !== 0x08 && (h[1] & 6) !== 0;
      if (sync) return 'audio';
    }
    if (h.length < 10 || h[0] !== 73 || h[1] !== 68 || h[2] !== 51 || h[3] < 2 || h[3] > 4) break;
    if ((h[6] | h[7] | h[8] | h[9]) & 0x80) break;
    offset += 10 + (h[6] << 21) + (h[7] << 14) + (h[8] << 7) + h[9];
    if (h[3] === 4 && (h[5] & 0x10)) offset += 10;
  }
  return 'unknown';
}

// A damaged sample description can hide a video track from the MP4 reader.
// Count just the direct trak boxes in moov. Skip media data by declared
// length, including extended sizes, and bound the number of header reads.
async function allMovieTracksIdentified(blob: Blob, count: number): Promise<boolean> {
  let end = blob.size;
  let inMovie = false;
  let tracks = 0;
  let pos = 0;
  for (let boxes = 0; pos < end && boxes < 256; boxes++) {
    const header = new DataView(await blob.slice(pos, pos + 16).arrayBuffer());
    if (header.byteLength < 8) return false;
    const size = header.getUint32(0);
    const type = header.getUint32(4);
    const start = pos + (size === 1 ? 16 : 8);
    if (start > end || (size === 1 && header.byteLength < 16)) return false;
    const next = size === 0 ? end : pos + (size === 1 ? Number(header.getBigUint64(8)) : size);
    if (next < start || next > end) return false;
    if (!inMovie && type === 0x6d6f6f76) { // moov
      inMovie = true;
      end = next;
      pos = start;
    } else {
      if (inMovie && type === 0x7472616b) tracks++; // trak
      pos = next;
    }
  }
  return pos === end && tracks === count;
}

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
export async function containerTracks(blob: Blob): Promise<TrackResult> {
  try {
    const input = new Input({
      source: new BlobSource(blob),
      formats: [WEBM, MATROSKA, MP4, QTFF, MP3, WAVE, FLAC, ADTS, OGG],
    });
    try {
      const tracks = await input.getTracks();
      if (tracks.some(track => track.isVideoTrack())) return 'requires-picture';
      const format = await input.getFormat();
      const count = tracks.length;
      if (format === MP3 || format === ADTS) {
        return count === 1 && tracks[0].isAudioTrack() ? await elementaryAudio(blob, format === ADTS) : 'unknown';
      }
      if (!count || !tracks.every(track => track.isAudioTrack())) return 'requires-picture';
      if (format === WEBM || format === MATROSKA) {
        return await onlyAudioTracksInWebm(blob, count) ? 'audio' : 'requires-picture';
      }
      if (format === MP4 || format === QTFF) {
        return await allMovieTracksIdentified(blob, count) ? 'audio' : 'requires-picture';
      }
      if (format === OGG && !await allOggStreamsIdentified(blob, count)) return 'requires-picture';
      return 'audio';
    } finally {
      input.dispose();
    }
  } catch {
    return 'unknown';
  }
}

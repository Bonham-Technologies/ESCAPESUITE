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

interface Box { type: string; start: number; end: number }

// The boxes laid end to end between two offsets, by their headers alone: media
// data is skipped by its declared length, extended sizes included, and the
// number of header reads is bounded. Stops after the first `until` box, and
// answers null for a length that does not add up.
async function boxesIn(blob: Blob, from: number, end: number, until?: string): Promise<Box[] | null> {
  const boxes: Box[] = [];
  let pos = from;
  while (pos < end) {
    const header = new DataView(await blob.slice(pos, pos + 16).arrayBuffer());
    if (boxes.length === 256 || header.byteLength < 8) return null;
    const size = header.getUint32(0);
    const type = String.fromCharCode(...new Uint8Array(header.buffer, 4, 4));
    const start = pos + (size === 1 ? 16 : 8);
    if (start > end || (size === 1 && header.byteLength < 16)) return null;
    const next = size === 0 ? end : pos + (size === 1 ? Number(header.getBigUint64(8)) : size);
    if (next < start || next > end) return null;
    boxes.push({ type, start, end: next });
    if (type === until) break;
    pos = next;
  }
  return boxes;
}

// Track kinds with nothing to look at: chapter titles and subtitles, timed
// metadata, timecode, streaming hints (ESCSUITE-720). Any other kind, or none
// named, may be a picture.
const NO_PICTURE_HANDLERS = new Set(['text', 'sbtl', 'subt', 'clcp', 'meta', 'tmcd', 'hint']);

async function handlerOf(blob: Blob, trak: Box): Promise<string | undefined> {
  const mdia = (await boxesIn(blob, trak.start, trak.end))?.find(box => box.type === 'mdia');
  const hdlr = mdia && (await boxesIn(blob, mdia.start, mdia.end))?.find(box => box.type === 'hdlr');
  // Version, flags and a predefined word come before the handler type.
  return hdlr && blob.slice(hdlr.start + 8, Math.min(hdlr.start + 12, hdlr.end)).text();
}

// A damaged sample description can hide a video track from the MP4 reader.
// Count the direct trak boxes in moov that could hold a picture or sound.
async function allMovieTracksIdentified(blob: Blob, count: number): Promise<boolean> {
  const moov = (await boxesIn(blob, 0, blob.size, 'moov'))?.find(box => box.type === 'moov');
  const boxes = moov && await boxesIn(blob, moov.start, moov.end);
  if (!boxes) return false;
  let tracks = 0;
  for (const box of boxes) {
    if (box.type === 'trak' && !NO_PICTURE_HANDLERS.has(await handlerOf(blob, box) ?? '')) tracks++;
  }
  return tracks === count;
}

// Mediabunny lists only the Opus and Vorbis streams of an Ogg. FLAC and Speex
// are sound it leaves out, and a Skeleton stream only describes the others
// (ESCSUITE-720); any further unlisted stream can be Theora video.
const UNLISTED_OGG_SOUND = ['\x7fFLAC', 'Speex   '];
const OGG_SKELETON = 'fishead\0';

// Each logical stream starts with one BOS page, all together before the first
// data page. Account for every one of them, reading only the page headers,
// lacing tables and the first bytes that name the codec.
async function allOggStreamsAreSound(blob: Blob, count: number): Promise<boolean> {
  let offset = 0;
  let listed = 0;
  let unlistedSound = 0;
  for (let stream = 0; stream <= 64; stream++) {
    const header = new Uint8Array(await blob.slice(offset, offset + 27 + 255 + 8).arrayBuffer());
    if (header.length < 27 || String.fromCharCode(...header.subarray(0, 4)) !== 'OggS') return false;
    if (!(header[5] & 2)) return listed === count && listed + unlistedSound > 0;
    const segments = header[26];
    const body = 27 + segments;
    if (header.length < body) return false;
    const name = String.fromCharCode(...header.subarray(body, body + 8));
    if (UNLISTED_OGG_SOUND.some(codec => name.startsWith(codec))) unlistedSound++;
    else if (name !== OGG_SKELETON) listed++;
    offset += body;
    for (let i = 0; i < segments; i++) offset += header[27 + i];
  }
  return false;
}

/**
 * Inspect headers only after a failed video load, including a 0×0 element, at
 * export (ESCSUITE-695) and at import (`processMediaFile`, ESCSUITE-720).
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
      if (format === OGG) {
        return await allOggStreamsAreSound(blob, count) ? 'audio' : 'requires-picture';
      }
      if (!count || !tracks.every(track => track.isAudioTrack())) return 'requires-picture';
      if (format === WEBM || format === MATROSKA) {
        return await onlyAudioTracksInWebm(blob, count) ? 'audio' : 'requires-picture';
      }
      if (format === MP4 || format === QTFF) {
        return await allMovieTracksIdentified(blob, count) ? 'audio' : 'requires-picture';
      }
      return 'audio';
    } finally {
      input.dispose();
    }
  } catch {
    return 'unknown';
  }
}

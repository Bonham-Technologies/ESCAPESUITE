/**
 * The ESCAPE Suite mark's app icons (ESCSUITE-613): what they are, where they
 * live, and the small binary helpers the generator, the hosted build and the
 * drift test share.
 *
 * One drawing, `packages/shared/brand/escapesuite-mark.svg`, is the source of
 * every icon. `scripts/generate-icons.mjs` (dev only, it needs `sharp`) renders
 * the set below into `packages/shared/brand/icons/`, which is committed, so no
 * build needs an image library. It also writes `icons.json`, a stamp of the
 * source's and each file's SHA-256, and the `data:` URL favicon of each app's
 * `index.html`. `scripts/offline.mjs` copies the set into each hosted app's
 * directory, lists it in that app's web manifest and links it from its pages.
 * `scripts/brand-icons.test.mjs` fails when any of them drifts from the source.
 *
 * Plain ESM with no dependencies, so `node --test` and the build can import it.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

/** The approved drawing, the one source of every icon. */
export const MARK_SOURCE = join(root, 'packages', 'shared', 'brand', 'escapesuite-mark.svg');
/** Where the generated icons are committed. */
export const ICONS_DIR = join(root, 'packages', 'shared', 'brand', 'icons');
/** The generator's stamp: the source's SHA-256 and each icon's, as last generated. */
export const STAMP_FILE = join(ICONS_DIR, 'icons.json');
/** The apps whose `index.html` carries the mark as its `data:` URL favicon. */
export const APP_PAGES = ['plan', 'craft', 'artist'].map((app) => join(root, 'apps', app, 'index.html'));

/** The ground colour, and the glyph's: the drawing's two fills. */
export const MARK_GROUND = '#0f6b70';
export const MARK_GLYPH = '#ffffff';

/**
 * How much the maskable icon shrinks the glyph about the centre, so its
 * corners sit inside the 80% safe zone (a circle of radius 0.4 × size).
 */
export const MASKABLE_SCALE = 0.8;

/** The favicon.ico's images. */
export const ICO_SIZES = [16, 32, 48];

/**
 * Every generated icon. `size` is the PNG's width and height (`any` for the
 * SVG, the ICO holds {@link ICO_SIZES}); `manifest` is its `purpose` in each
 * app's web manifest, or null when the manifest does not list it (the pages
 * link those).
 */
export const BRAND_ICONS = Object.freeze([
  Object.freeze({ file: 'icon.svg', type: 'image/svg+xml', size: 'any', manifest: 'any' }),
  Object.freeze({ file: 'favicon.ico', type: 'image/x-icon', size: 'ico', manifest: null }),
  Object.freeze({ file: 'apple-touch-icon.png', type: 'image/png', size: 180, manifest: null }),
  Object.freeze({ file: 'icon-192.png', type: 'image/png', size: 192, manifest: 'any' }),
  Object.freeze({ file: 'icon-512.png', type: 'image/png', size: 512, manifest: 'any' }),
  Object.freeze({ file: 'icon-maskable-512.png', type: 'image/png', size: 512, manifest: 'maskable' }),
]);

/** Hex SHA-256 of `bytes`. */
export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The committed stamp (`icons.json`). */
export function readStamp(file = STAMP_FILE) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/**
 * The source drawing with its glyph shrunk to {@link MASKABLE_SCALE} about the
 * centre, on the same full-bleed ground: the maskable icon. The glyph is the
 * same path, transformed, never redrawn.
 */
export function maskableSvg(source) {
  const glyph = /<path id="glyph"[^>]*\/>/;
  if (!glyph.test(source)) throw new Error('the mark has no <path id="glyph"/>');
  return source.replace(
    glyph,
    (path) => `<g transform="translate(256 256) scale(${MASKABLE_SCALE}) translate(-256 -256)">${path}</g>`
  );
}

/**
 * The bounding box of the glyph path's `d`, which uses only M, H, V, h, v and
 * z (straight edges): `{ minX, minY, maxX, maxY }` in the 512 × 512 viewBox.
 */
export function glyphBounds(source) {
  const d = /<path id="glyph"[^>]*\sd="([^"]+)"/.exec(source)?.[1];
  if (d === undefined) throw new Error('the mark has no glyph path');
  let x = 0;
  let y = 0;
  let startX = 0;
  let startY = 0;
  const xs = [];
  const ys = [];
  for (const [, command, args] of d.matchAll(/([MHVhvZz])([^MHVhvZz]*)/g)) {
    const numbers = args.trim() === '' ? [] : args.trim().split(/[\s,]+/).map(Number);
    if (command === 'M') {
      [x, y] = numbers;
      [startX, startY] = numbers;
    } else if (command === 'H') x = numbers[0];
    else if (command === 'V') y = numbers[0];
    else if (command === 'h') x += numbers[0];
    else if (command === 'v') y += numbers[0];
    else {
      x = startX;
      y = startY;
    }
    xs.push(x);
    ys.push(y);
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/**
 * An ICO file holding `images` (`[{ size, png }]`) as PNG entries, the format
 * every browser and Windows since Vista reads.
 */
export function icoFromPngs(images) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const entries = [];
  let offset = 6 + 16 * images.length;
  for (const { size, png } of images) {
    const entry = Buffer.alloc(16);
    entry.writeUInt8(size >= 256 ? 0 : size, 0);
    entry.writeUInt8(size >= 256 ? 0 : size, 1);
    entry.writeUInt8(0, 2);
    entry.writeUInt8(0, 3);
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += png.length;
  }
  return Buffer.concat([header, ...entries, ...images.map(({ png }) => png)]);
}

/** The entries of an ICO file: `[{ width, height, png }]`. Throws on anything else. */
export function readIco(bytes) {
  if (bytes.length < 6 || bytes.readUInt16LE(0) !== 0 || bytes.readUInt16LE(2) !== 1) {
    throw new Error('not an ICO file');
  }
  const count = bytes.readUInt16LE(4);
  const images = [];
  for (let i = 0; i < count; i++) {
    const at = 6 + 16 * i;
    const length = bytes.readUInt32LE(at + 8);
    const offset = bytes.readUInt32LE(at + 12);
    images.push({
      width: bytes[at] || 256,
      height: bytes[at + 1] || 256,
      png: bytes.subarray(offset, offset + length),
    });
  }
  return images;
}

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** A PNG's header: `{ width, height, bitDepth, colorType }`. Throws on anything else. */
export function readPngHeader(bytes) {
  if (bytes.length < 33 || !bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.toString('latin1', 12, 16) !== 'IHDR') {
    throw new Error('not a PNG file');
  }
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24],
    colorType: bytes[25],
  };
}

/**
 * Decodes an 8-bit, non-interlaced RGB (colour type 2) or RGBA (6) PNG, the
 * only kinds the generator writes: `{ width, height, channels, pixel(x, y) }`,
 * where `pixel` answers `[r, g, b, a]`. Enough for the drift test to look at
 * what an icon actually shows without an image library.
 */
export function decodePng(bytes) {
  const { width, height, bitDepth, colorType } = readPngHeader(bytes);
  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || bytes[28] !== 0) {
    throw new Error(`unsupported PNG: bit depth ${bitDepth}, colour type ${colorType}, interlace ${bytes[28]}`);
  }
  const channels = colorType === 6 ? 4 : 3;
  const idat = [];
  for (let at = 8; at < bytes.length; ) {
    const length = bytes.readUInt32BE(at);
    const type = bytes.toString('latin1', at + 4, at + 8);
    if (type === 'IDAT') idat.push(bytes.subarray(at + 8, at + 8 + length));
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  const out = Buffer.alloc(stride * height);
  for (let row = 0; row < height; row++) {
    const filter = raw[row * (stride + 1)];
    const line = raw.subarray(row * (stride + 1) + 1, (row + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const left = i >= channels ? out[row * stride + i - channels] : 0;
      const up = row > 0 ? out[(row - 1) * stride + i] : 0;
      const upLeft = row > 0 && i >= channels ? out[(row - 1) * stride + i - channels] : 0;
      let predictor = 0;
      if (filter === 1) predictor = left;
      else if (filter === 2) predictor = up;
      else if (filter === 3) predictor = (left + up) >> 1;
      else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        predictor = pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[row * stride + i] = (line[i] + predictor) & 0xff;
    }
  }
  return {
    width,
    height,
    channels,
    pixel(x, y) {
      const at = y * stride + x * channels;
      return [out[at], out[at + 1], out[at + 2], channels === 4 ? out[at + 3] : 255];
    },
  };
}

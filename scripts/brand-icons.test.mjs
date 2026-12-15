/**
 * The ESCAPE Suite mark's icons (ESCSUITE-613): one source drawing, and every
 * icon, favicon link and manifest entry generated from it and still matching it.
 *
 * Fails when the source changes and the icons were not regenerated (the stamp's
 * source hash), when a committed icon is not the one the generator wrote (its
 * hash), when an icon is the wrong size or no longer shows the mark (decoded
 * pixels), when an app's page lost or carries a stale favicon, and when a hosted
 * page or manifest misses an icon. To fix a drift: `node scripts/generate-icons.mjs`.
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import {
  APP_PAGES,
  BRAND_ICONS,
  ICONS_DIR,
  ICO_SIZES,
  MARK_SOURCE,
  MASKABLE_SCALE,
  decodePng,
  glyphBounds,
  icoFromPngs,
  maskableSvg,
  readIco,
  readPngHeader,
  readStamp,
  sha256,
} from './brand-icons.mjs';
import { MANIFEST_FILE, OFFLINE_APPS, htmlFilesOf, writeOfflineSupport } from './offline.mjs';
import { markDataUri, markSvgForDataUri, stripComments } from '../packages/shared/brand/mark.js';

const here = dirname(fileURLToPath(import.meta.url));
const REGENERATE = 'run `node scripts/generate-icons.mjs` and commit the result';
const source = readFileSync(MARK_SOURCE, 'utf8');
const icon = (file) => readFileSync(join(ICONS_DIR, file));

const tmpDirs = [];
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

/** The approved drawing, exactly (the owner's pick: Frame). */
const APPROVED_RECT = '<rect id="background" width="512" height="512" fill="#0f6b70"/>';
const APPROVED_GLYPH =
  '<path id="glyph" fill="#ffffff" d="M96 96h120v40h-80v80H96zM416 96H296v40h80v80h40zM416 416H296v-40h80v-80h40zM96 416h120v-40h-80v-80H96zM200 200h112v112H200z"/>';

const TEAL = [0x0f, 0x6b, 0x70];
const WHITE = [255, 255, 255];
function assertColour(actual, expected, what) {
  const close = expected.every((channel, i) => Math.abs(actual[i] - channel) <= 2) && actual[3] === 255;
  assert.ok(close, `${what}: rgba(${actual.join(', ')}) is not rgb(${expected.join(', ')}), opaque`);
}

/** Every PNG the mark is drawn into, plain or maskable, at its own size. */
function assertShowsMark(png, what, { maskable = false } = {}) {
  const image = decodePng(png);
  const at = (v) => Math.floor((v / 512) * image.width);
  assertColour(image.pixel(0, 0), TEAL, `${what} top-left corner`);
  assertColour(image.pixel(image.width - 1, image.height - 1), TEAL, `${what} bottom-right corner`);
  assertColour(image.pixel(at(256), at(256)), WHITE, `${what} centre`);
  if (image.width >= 180) {
    // A point on the plain glyph's top-left bracket that the maskable glyph,
    // shrunk about the centre, leaves on the ground; and one it moves onto.
    assertColour(image.pixel(at(110), at(110)), maskable ? TEAL : WHITE, `${what} (110, 110)`);
    if (maskable) assertColour(image.pixel(at(140), at(140)), WHITE, `${what} (140, 140)`);
  }
}

test('the source is the approved drawing, committed once, with one comment line inside its root', () => {
  assert.match(source, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="512" height="512" viewBox="0 0 512 512">\n/);
  assert.ok(source.includes(APPROVED_RECT), 'the ground is not the approved one');
  assert.ok(source.includes(APPROVED_GLYPH), 'the glyph is not the approved one');
  assert.equal(source.match(/<!--/g)?.length, 1);
  const drawing = stripComments(source).replace(/\s+/g, ' ').trim();
  assert.equal(
    drawing,
    `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512"> ${APPROVED_RECT} ${APPROVED_GLYPH} </svg>`
  );
});

test('the icons were generated from the current source (the stamp)', () => {
  const stamp = readStamp();
  assert.equal(stamp.source, sha256(readFileSync(MARK_SOURCE)), `the source changed since the icons were generated: ${REGENERATE}`);
  assert.deepEqual(Object.keys(stamp.files).sort(), BRAND_ICONS.map(({ file }) => file).sort());
  for (const { file } of BRAND_ICONS) {
    assert.ok(existsSync(join(ICONS_DIR, file)), `${file} is missing: ${REGENERATE}`);
    assert.equal(sha256(icon(file)), stamp.files[file], `${file} is not the file the generator wrote: ${REGENERATE}`);
  }
});

test('icon.svg is the source itself', () => {
  assert.equal(icon('icon.svg').toString('utf8'), source);
});

test('each PNG is its size, opaque, and shows the mark', () => {
  for (const { file, size, manifest } of BRAND_ICONS) {
    if (typeof size !== 'number') continue;
    const header = readPngHeader(icon(file));
    assert.deepEqual([header.width, header.height], [size, size], file);
    assert.equal(header.colorType, 2, `${file} has an alpha channel: an install icon must be opaque, full bleed`);
    assertShowsMark(icon(file), file, { maskable: manifest === 'maskable' });
  }
});

test('favicon.ico holds the mark at 16, 32 and 48 px', () => {
  const images = readIco(icon('favicon.ico'));
  assert.deepEqual(images.map(({ width, height }) => [width, height]), ICO_SIZES.map((s) => [s, s]));
  for (const { width, png } of images) {
    const header = readPngHeader(png);
    assert.deepEqual([header.width, header.height], [width, width]);
    assertShowsMark(png, `favicon.ico ${width} px`);
  }
});

test('the maskable glyph sits inside the 80% safe zone; the plain one would not', () => {
  const radius = 0.4 * 512;
  const farthest = ({ minX, minY, maxX, maxY }, scale) =>
    Math.max(...[minX, maxX].flatMap((x) => [minY, maxY].map((y) => Math.hypot(x - 256, y - 256)))) * scale;
  const bounds = glyphBounds(source);
  assert.deepEqual(bounds, { minX: 96, minY: 96, maxX: 416, maxY: 416 });
  assert.ok(farthest(bounds, 1) > radius, 'the plain glyph reaches outside the safe zone');
  assert.ok(farthest(bounds, MASKABLE_SCALE) <= radius, 'the maskable glyph reaches outside the safe zone');
  const maskable = maskableSvg(source);
  assert.ok(maskable.includes(`<g transform="translate(256 256) scale(${MASKABLE_SCALE}) translate(-256 -256)">${APPROVED_GLYPH}</g>`));
  assert.ok(maskable.includes(APPROVED_RECT));
});

test('icoFromPngs and readIco round-trip PNG entries', () => {
  const pngs = [Buffer.from('aaaa'), Buffer.from('bbbbbbbb')];
  const ico = icoFromPngs([{ size: 16, png: pngs[0] }, { size: 256, png: pngs[1] }]);
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 2]);
  const images = readIco(ico);
  assert.deepEqual(images.map(({ width }) => width), [16, 256]);
  assert.deepEqual(images.map(({ png }) => png.toString()), ['aaaa', 'bbbbbbbb']);
  assert.throws(() => readIco(Buffer.from('nope!!')), /not an ICO/);
  assert.throws(() => readPngHeader(Buffer.alloc(40)), /not a PNG/);
});

test('the data: URL encoder gives back the minified source', () => {
  const uri = markDataUri(source);
  assert.match(uri, /^data:image\/svg\+xml,%3Csvg /);
  assert.doesNotMatch(uri, /["<>#]/);
  const decoded = decodeURIComponent(uri.slice('data:image/svg+xml,'.length));
  assert.equal(decoded, markSvgForDataUri(source));
  assert.doesNotMatch(decoded, /<!--|"/);
  assert.ok(decoded.includes("fill='#0f6b70'") && decoded.includes("fill='#ffffff'"));
});

test("every app's page has exactly one favicon, the mark as a data: URL", () => {
  for (const page of APP_PAGES) {
    const html = readFileSync(page, 'utf8');
    const icons = [...html.matchAll(/<link rel="icon"[^>]*>/g)].map(([link]) => link);
    assert.deepEqual(icons, [`<link rel="icon" type="image/svg+xml" href="${markDataUri(source)}" />`], `${page}: ${REGENERATE}`);
  }
});

/** A hosted dist/ from the apps' real pages, with a hub route copy and its 404 page. */
function hostedDist({ killSwitch = false } = {}) {
  const dist = mkdtempSync(join(tmpdir(), 'escsuite-613-'));
  tmpDirs.push(dist);
  const [plan, craft, artist] = APP_PAGES;
  for (const [page, to] of [
    [plan, 'index.html'],
    [plan, 'privacy/index.html'],
    [plan, '404.html'],
    [craft, 'craft/index.html'],
    [artist, 'artist/index.html'],
  ]) {
    mkdirSync(dirname(join(dist, to)), { recursive: true });
    cpSync(page, join(dist, to));
  }
  const vercelConfig = JSON.parse(readFileSync(join(here, '..', 'vercel.json'), 'utf8'));
  writeOfflineSupport(dist, vercelConfig.rewrites, { killSwitch });
  return dist;
}

for (const killSwitch of [false, true]) {
  test(`every hosted page links the svg, ico and apple-touch icons, and each answers from its app${killSwitch ? ' (kill switch)' : ''}`, () => {
    const dist = hostedDist({ killSwitch });
    for (const app of OFFLINE_APPS) {
      const files = htmlFilesOf(dist, app);
      assert.ok(files.length >= (app.id === 'plan' ? 3 : 1), `${app.id} pages: ${files}`);
      for (const file of files) {
        const html = readFileSync(file, 'utf8');
        const has = (link) => assert.equal(html.split(link).length - 1, 1, `${file} lacks ${link}`);
        has(`<link rel="icon" type="image/svg+xml" href="${markDataUri(source)}" />`);
        has(`<link rel="icon" href="${app.scope}favicon.ico" sizes="32x32" />`);
        has(`<link rel="apple-touch-icon" href="${app.scope}apple-touch-icon.png" />`);
        has(`<link rel="manifest" href="${app.scope}${MANIFEST_FILE}" />`);
      }
      for (const { file } of BRAND_ICONS) {
        assert.ok(icon(file).equals(readFileSync(join(dist, app.dir, file))), `${app.id}: ${file} is not the brand icon`);
      }
    }
  });
}

test("each app's manifest lists the svg, 192, 512 and maskable icons, each the size it says", () => {
  const dist = hostedDist();
  for (const app of OFFLINE_APPS) {
    const manifest = JSON.parse(readFileSync(join(dist, app.dir, MANIFEST_FILE), 'utf8'));
    assert.deepEqual(
      manifest.icons.map(({ src, sizes, type, purpose }) => [src, sizes, type, purpose]),
      [
        [`${app.scope}icon.svg`, 'any', 'image/svg+xml', 'any'],
        [`${app.scope}icon-192.png`, '192x192', 'image/png', 'any'],
        [`${app.scope}icon-512.png`, '512x512', 'image/png', 'any'],
        [`${app.scope}icon-maskable-512.png`, '512x512', 'image/png', 'maskable'],
      ]
    );
    for (const { src, sizes, type } of manifest.icons) {
      const bytes = readFileSync(join(dist, src));
      if (type === 'image/svg+xml') {
        assert.equal(bytes.toString('utf8'), source, src);
        continue;
      }
      const { width, height } = readPngHeader(bytes);
      assert.equal(`${width}x${height}`, sizes, src);
    }
  }
});

test('comments are stripped until none is left, and an unclosed one is refused', () => {
  assert.equal(stripComments('<a><!-- x --></a>'), '<a></a>');
  assert.equal(stripComments('<a><!<!-- x -->-- y --></a>'), '<a></a>');
  assert.throws(() => stripComments('<a><!-- never closed</a>'), /unclosed/);
  assert.throws(() => markSvgForDataUri('<svg><!-- open'), /unclosed/);
});

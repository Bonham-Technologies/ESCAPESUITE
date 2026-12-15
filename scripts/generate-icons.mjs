#!/usr/bin/env node

/**
 * Renders the ESCAPE Suite mark's app icons from its one source (ESCSUITE-613).
 *
 *   node scripts/generate-icons.mjs
 *
 * Dev only: run it after editing `packages/shared/brand/escapesuite-mark.svg`
 * and commit what it writes. No build runs it, so no build needs `sharp` (a
 * root devDependency, loaded here alone). It writes, into
 * `packages/shared/brand/icons/`, every icon `scripts/brand-icons.mjs` lists:
 *
 *   - `icon.svg`, the source itself;
 *   - `favicon.ico`, PNG images at 16, 32 and 48 px;
 *   - `apple-touch-icon.png` (180 px), `icon-192.png` and `icon-512.png`, the
 *     drawing full bleed, opaque;
 *   - `icon-maskable-512.png`, the glyph shrunk into the 80% safe zone on the
 *     same ground;
 *   - `icons.json`, the stamp the drift test checks: the source's SHA-256 and
 *     each icon's;
 *
 * and puts the mark as the `data:` URL favicon into each app's `index.html`
 * (dev servers and the standalone single-file builds use that one).
 * `scripts/brand-icons.test.mjs` fails until this has been run after a change.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  APP_PAGES,
  BRAND_ICONS,
  ICONS_DIR,
  ICO_SIZES,
  MARK_SOURCE,
  STAMP_FILE,
  icoFromPngs,
  maskableSvg,
  sha256,
} from './brand-icons.mjs';
import { markDataUri } from '../packages/shared/brand/mark.js';

const { default: sharp } = await import('sharp');

/** `svg` rasterised at `size` × `size`, as an opaque RGB PNG or (for the ICO) RGBA. */
async function render(svg, size, { alpha = false } = {}) {
  // Rasterise at the target size rather than scaling a larger bitmap, so the
  // small sizes stay as crisp as the drawing allows.
  let image = sharp(Buffer.from(svg), { density: (72 * size) / 512 }).resize(size, size);
  image = alpha ? image.ensureAlpha() : image.flatten({ background: '#0f6b70' }).removeAlpha();
  return image.png({ compressionLevel: 9, adaptiveFiltering: false }).toBuffer();
}

const source = readFileSync(MARK_SOURCE, 'utf8');
const files = {};
for (const { file, size, manifest } of BRAND_ICONS) {
  let bytes;
  if (file === 'icon.svg') bytes = Buffer.from(source, 'utf8');
  else if (size === 'ico') {
    bytes = icoFromPngs(
      await Promise.all(ICO_SIZES.map(async (s) => ({ size: s, png: await render(source, s, { alpha: true }) })))
    );
  } else bytes = await render(manifest === 'maskable' ? maskableSvg(source) : source, size);
  writeFileSync(join(ICONS_DIR, file), bytes);
  files[file] = sha256(bytes);
  console.log(`  → ${file} (${bytes.length} bytes)`);
}
writeFileSync(
  STAMP_FILE,
  JSON.stringify(
    {
      comment: 'Written by scripts/generate-icons.mjs from escapesuite-mark.svg; checked by scripts/brand-icons.test.mjs.',
      source: sha256(readFileSync(MARK_SOURCE)),
      files,
    },
    null,
    2
  ) + '\n'
);

const favicon = `<link rel="icon" type="image/svg+xml" href="${markDataUri(source)}" />`;
for (const page of APP_PAGES) {
  const html = readFileSync(page, 'utf8');
  const links = html.match(/<link rel="icon"[^>]*>/g) ?? [];
  if (links.length !== 1) throw new Error(`${page} has ${links.length} <link rel="icon">; expected exactly one`);
  writeFileSync(page, html.replace(links[0], () => favicon));
  console.log(`  → ${page}: favicon`);
}

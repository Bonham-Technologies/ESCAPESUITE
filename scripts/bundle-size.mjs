#!/usr/bin/env node
/**
 * Prints the brotli-compressed size of what a browser downloads first for each
 * app, from a built `dist/` (ESCSUITE-640). `pnpm size` runs it after
 * `pnpm build:deploy` (or `pnpm build:intranet`), so the weekly figures always
 * come from one fixed method:
 *
 *   - hub:     `dist/index.html` plus the `/assets/*.js` and `/assets/*.css`
 *              files it references (the first visit's JS and CSS).
 *   - CRAFT:   `dist/craft/index.html` (a single-file build).
 *   - ARTIST:  `dist/artist/index.html` (a single-file build), then each
 *              worker chunk it loads lazily (`decodeWorker-<hash>.js`,
 *              `speechWorker-<hash>.js`) on its own line, not added to the
 *              ARTIST figure.
 *
 * Each file is compressed alone with Node's brotli at quality 4
 * (`BROTLI_QUALITY`), with the default window, and the sizes are summed per
 * row. Sizes are printed in bytes and in kB (1 kB = 1000 bytes). Fonts,
 * icons and images are left out: they are cached or lazy, and the figures are
 * meant to track the code.
 *
 *   node scripts/bundle-size.mjs [distDir]      (default: dist)
 *   node scripts/bundle-size.mjs --json [distDir]
 *
 * Exit status: 0 with every row measured, 1 when an entry HTML or a file it
 * references is missing (build first), 2 for a usage error.
 *
 * Plain ESM with no dependencies. Tests: scripts/bundle-size.test.mjs
 * (pnpm test:scripts). Method and current figures:
 * docs/reference/performance-benchmarks.md, "Bundle sizes".
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants } from 'node:zlib';

/** The brotli quality every figure uses. Changing it breaks week-to-week comparison. */
export const BROTLI_QUALITY = 4;

/** Brotli size of `bytes` at `BROTLI_QUALITY`. */
export function brotliSize(bytes) {
  return brotliCompressSync(bytes, {
    params: { [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY },
  }).length;
}

/** Root-relative `/…\.js` and `/…\.css` paths an HTML page references by `src` or `href`. */
export function referencedAssets(html) {
  const refs = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\/[^"?#]+?\.(?:js|css))"/g)) {
    refs.add(match[1]);
  }
  return [...refs].sort();
}

/** Worker chunk filenames (`<name>Worker-<hash>.js`) named inside an HTML page's inlined JS. */
export function workerChunks(html) {
  const refs = new Set();
  for (const match of html.matchAll(/\b[a-z][A-Za-z0-9]*Worker-[A-Za-z0-9_-]+\.js\b/g)) {
    refs.add(match[0]);
  }
  return [...refs].sort();
}

/**
 * Measures `distDir`. Returns `{ rows, missing }`: each row is
 * `{ name, files, raw, brotli }` (files relative to `distDir`), and `missing`
 * lists every expected file that is not there.
 */
export function measure(distDir) {
  const missing = [];
  const rows = [];

  const row = (name, files) => {
    let raw = 0;
    let brotli = 0;
    for (const file of files) {
      const bytes = readFileSync(join(distDir, file));
      raw += bytes.length;
      brotli += brotliSize(bytes);
    }
    rows.push({ name, files, raw, brotli });
  };

  const present = (file) => {
    const path = join(distDir, file);
    if (existsSync(path) && statSync(path).isFile()) return true;
    missing.push(file);
    return false;
  };

  if (present('index.html')) {
    const assets = referencedAssets(readFileSync(join(distDir, 'index.html'), 'utf8'))
      .map((ref) => ref.slice(1))
      .filter(present);
    row('hub', ['index.html', ...assets]);
  }

  if (present('craft/index.html')) row('CRAFT', ['craft/index.html']);

  if (present('artist/index.html')) {
    row('ARTIST', ['artist/index.html']);
    const workers = workerChunks(readFileSync(join(distDir, 'artist/index.html'), 'utf8'));
    // The decode worker's row is part of the method: never drop it silently.
    if (!workers.some((w) => w.startsWith('decodeWorker-'))) missing.push('artist/decodeWorker-<hash>.js');
    for (const worker of workers) {
      const file = `artist/${worker}`;
      if (present(file)) row(`ARTIST ${worker.replace(/-[A-Za-z0-9_-]+\.js$/, '')}`, [file]);
    }
  }

  return { rows, missing };
}

/** `211769` → `211.8 kB`. */
export function formatKB(bytes) {
  return `${(bytes / 1000).toFixed(1)} kB`;
}

/** The plain-text table `pnpm size` prints. */
export function formatTable(rows) {
  const width = Math.max(...rows.map((r) => r.name.length), 4);
  const lines = [
    `Brotli (quality ${BROTLI_QUALITY}) sizes, 1 kB = 1000 bytes`,
    '',
    `${'App'.padEnd(width)}  ${'brotli'.padStart(10)}  ${'bytes'.padStart(9)}  ${'raw'.padStart(10)}  files`,
  ];
  for (const r of rows) {
    lines.push(
      `${r.name.padEnd(width)}  ${formatKB(r.brotli).padStart(10)}  ${String(r.brotli).padStart(9)}  ${formatKB(r.raw).padStart(10)}  ${r.files.length}`,
    );
  }
  return lines.join('\n');
}

function main(argv) {
  const args = argv.slice(2);
  const json = args.includes('--json');
  const rest = args.filter((a) => a !== '--json');
  if (rest.length > 1 || rest.some((a) => a.startsWith('-'))) {
    console.error('Usage: node scripts/bundle-size.mjs [--json] [distDir]');
    return 2;
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const distDir = rest[0] ? resolve(rest[0]) : join(root, 'dist');
  const { rows, missing } = measure(distDir);
  if (missing.length > 0) {
    console.error(`Missing from ${distDir} (run pnpm build:deploy first):`);
    for (const file of missing) console.error(`  ${file}`);
    return 1;
  }
  if (json) {
    console.log(JSON.stringify({ quality: BROTLI_QUALITY, rows }, null, 2));
  } else {
    console.log(formatTable(rows));
  }
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv);
}

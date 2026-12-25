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
 *   node scripts/bundle-size.mjs --check [hubDistDir]   (default: apps/plan/dist)
 *
 * `--check` (ESCSUITE-673, run by ci.yml's `build` job) reads the hub's own
 * build alone, before the apps are combined, and fails when the landing page's
 * JavaScript (every script and modulepreload `index.html` references) is over
 * `LANDING_JS_CEILING`, or when it holds a sentence from the `<main>` of
 * another hub page: each of those has a chunk of its own, loaded when its page
 * is opened. The page descriptions in `src/lib/routeMeta.ts` stay in the landing
 * bundle, so each page's own description is taken out of it before the search,
 * in case the page says the same thing in its text.
 *
 * Exit status: 0 with every row measured (or the check passed), 1 when an
 * entry HTML or a file it references is missing (build first) or the check
 * failed, 2 for a usage error.
 *
 * Plain ESM with no dependencies. Tests: scripts/bundle-size.test.mjs
 * (pnpm test:scripts). Method and current figures:
 * docs/reference/performance-benchmarks.md, "Bundle sizes".
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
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

/** The most JavaScript the hub's landing page may load, brotli as above: 95 kB (ESCSUITE-673). */
export const LANDING_JS_CEILING = 95_000;

/** Hub pages `--check` refuses to run without, so an incomplete build cannot pass it. */
const REQUIRED_PAGES = ['/privacy', '/terms', '/limitations', '/docs'];

/** A sentence shorter than this, in letters and digits, is too common to prove anything. */
const MIN_SENTENCE = 30;

/**
 * `text` as its lower-case ASCII letters and digits alone, with HTML entities
 * and JavaScript escapes dropped, so a sentence reads the same in a page's
 * HTML and in the script that would render it.
 */
export function squash(text) {
  return text
    .replace(/&(?:#\d+|#x[0-9a-f]+|[a-z]+);/gi, '')
    .replace(/\\(?:u[0-9a-f]{4}|x[0-9a-f]{2}|.)/gi, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');
}

/** The sentences a pre-rendered page shows in its `<main>`, each at least `MIN_SENTENCE` long once squashed. */
export function mainSentences(html) {
  const main = /<main\b[^>]*>([\s\S]*)<\/main>/.exec(html)?.[1] ?? '';
  return main
    .split(/<[^>]*>/)
    .flatMap((text) => text.split(/(?<=[.!?])\s+/))
    .map((sentence) => sentence.replace(/\s+/g, ' ').trim())
    .filter((sentence) => squash(sentence).length >= MIN_SENTENCE);
}

/** The page's `<meta name="description">`, or an empty string. */
function descriptionOf(html) {
  return /<meta\s+name="description"\s+content="([^"]*)"/.exec(html)?.[1] ?? '';
}

/** The pre-rendered hub pages in `distDir` besides the landing page, `{ route, file, html }`, sorted. */
function hubPages(distDir) {
  return readdirSync(distDir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name === 'index.html')
    .map((entry) => relative(distDir, join(entry.parentPath, entry.name)).split(sep).join('/'))
    .sort()
    .flatMap((file) => {
      const html = readFileSync(join(distDir, file), 'utf8');
      const route = /<div id="root" data-prerendered="(\/[^"]+)"/.exec(html)?.[1];
      return route === undefined ? [] : [{ route, file, html }];
    });
}

/**
 * Checks the hub's own build in `distDir`: `{ files, total, problems }`, where
 * `files` is `{ file, brotli }` for each script the landing page loads and
 * `problems` is `[]` when it passes.
 */
export function checkLanding(distDir) {
  const path = (file) => join(distDir, file);
  if (!existsSync(path('index.html'))) {
    return { files: [], total: 0, problems: [`${path('index.html')} is missing: build the hub first (pnpm build:plan)`] };
  }
  const problems = [];
  const files = [];
  let code = '';
  for (const ref of referencedAssets(readFileSync(path('index.html'), 'utf8'))) {
    if (!ref.endsWith('.js')) continue;
    const file = ref.slice(1);
    if (!existsSync(path(file))) {
      problems.push(`${file} is missing, and index.html references it`);
      continue;
    }
    const bytes = readFileSync(path(file));
    files.push({ file, brotli: brotliSize(bytes) });
    code += `${squash(bytes.toString('utf8'))}\n`;
  }
  if (files.length === 0) problems.push('index.html references no script');

  const total = files.reduce((sum, { brotli }) => sum + brotli, 0);
  if (total > LANDING_JS_CEILING) {
    problems.push(`the landing page's JavaScript is ${total - LANDING_JS_CEILING} bytes over its ceiling`);
  }

  const pages = hubPages(distDir);
  for (const route of REQUIRED_PAGES) {
    if (!pages.some((page) => page.route === route)) problems.push(`${route} has no pre-rendered page to compare with`);
  }
  for (const { html } of pages) {
    const description = squash(descriptionOf(html));
    if (description !== '') code = code.replaceAll(description, '\n');
  }
  for (const { route, file, html } of pages) {
    const sentences = mainSentences(html);
    if (sentences.length === 0) problems.push(`${file} has no sentence in its <main> to look for`);
    const found = sentences.find((sentence) => code.includes(squash(sentence)));
    if (found !== undefined) {
      problems.push(`the landing page's JavaScript holds text from ${route}, which belongs in that page's own chunk: ${JSON.stringify(found)}`);
    }
  }
  return { files, total, problems };
}

/** What `--check` prints, passing or failing: each file, the total and the ceiling. */
export function formatLanding({ files, total }) {
  return [
    `Landing page JavaScript, brotli (quality ${BROTLI_QUALITY}), 1 kB = 1000 bytes`,
    '',
    ...files.map(({ file, brotli }) => `  ${formatKB(brotli).padStart(9)}  ${file}`),
    `  ${formatKB(total).padStart(9)}  total (ceiling ${formatKB(LANDING_JS_CEILING)})`,
  ].join('\n');
}

function check(distDir) {
  const result = checkLanding(distDir);
  if (result.problems.length === 0) {
    console.log(formatLanding(result));
    return 0;
  }
  console.error(formatLanding(result));
  console.error(`\nFailed for ${distDir}:`);
  for (const problem of result.problems) console.error(`  - ${problem}`);
  return 1;
}

function main(argv) {
  const args = argv.slice(2);
  const json = args.includes('--json');
  const checking = args.includes('--check');
  const rest = args.filter((a) => a !== '--json' && a !== '--check');
  if (rest.length > 1 || rest.some((a) => a.startsWith('-')) || (json && checking)) {
    console.error('Usage: node scripts/bundle-size.mjs [--json] [distDir]');
    console.error('       node scripts/bundle-size.mjs --check [hubDistDir]');
    return 2;
  }
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  if (checking) return check(rest[0] ? resolve(rest[0]) : join(root, 'apps/plan/dist'));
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

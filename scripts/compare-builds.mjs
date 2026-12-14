#!/usr/bin/env node
/**
 * Checks that the offline single-file builds rebuild byte for byte
 * (ESCSUITE-509).
 *
 * The three files `pnpm build:standalone` writes, `apps/craft/dist/index.html`,
 * `apps/artist/dist/index.html` and `apps/plan/dist-docs/docs.html`, are the
 * release assets `ESCAPECRAFT-<version>.html`, `ESCAPEARTIST-<version>.html`
 * and `ESCAPESUITE-docs-<version>.html` (the offline docs, ESCSUITE-588,
 * named by the umbrella version). This script compares them in one of two
 * ways:
 *
 *   node scripts/compare-builds.mjs <checkout-a> <checkout-b>
 *     Two checkouts of the same commit, each already built. Fails on any byte
 *     difference and prints where the files first differ. CI's
 *     reproducible-build workflow runs this.
 *
 *   node scripts/compare-builds.mjs --sums <SHA256SUMS.txt> [<checkout>]
 *     One built checkout (default: the one this script is in) against a
 *     release's SHA256SUMS.txt. The versioned names come from each app's
 *     package.json; a `-latest.html` alias, when listed, must match too. The
 *     release workflow's verify job and docs/VERIFY.md ("Rebuild it yourself")
 *     run this.
 *
 * Exit status: 0 when every file matches, 1 when any differs or is missing,
 * 2 for a usage error or a malformed SHA256SUMS.txt.
 *
 * The headless render kit tarball is not compared: it is not reproducible
 * (docs/VERIFY.md says why).
 *
 * Plain ESM with no dependencies. Tests: scripts/compare-builds.test.mjs
 * (pnpm test:scripts).
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * The offline builds, the file each build writes, and its release name. A
 * build with an `app` carries that app's version; the docs file, with none,
 * carries the umbrella release's (`umbrellaVersion`).
 */
export const BUILDS = Object.freeze([
  Object.freeze({ app: 'craft', name: 'ESCAPECRAFT', output: 'apps/craft/dist/index.html' }),
  Object.freeze({ app: 'artist', name: 'ESCAPEARTIST', output: 'apps/artist/dist/index.html' }),
  Object.freeze({ app: null, name: 'ESCAPESUITE-docs', output: 'apps/plan/dist-docs/docs.html' }),
]);

/**
 * Where Vite reads `.env` files for the offline builds (each app's own root;
 * see `envDir` in Vite's docs). Any such file except `.env.example` can change
 * the build.
 */
const ENV_DIRS = Object.freeze(['apps/craft', 'apps/artist']);

const SUMS_LINE = /^([0-9a-f]{64}) [ *](.+)$/;

/** The hex SHA-256 of a buffer. */
export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

/**
 * The first byte at which `a` and `b` differ, as `{ offset }`, or null when
 * they are equal. A buffer that is a prefix of the other differs at the
 * shorter one's end.
 */
export function firstDifference(a, b) {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    if (a[i] !== b[i]) return { offset: i };
  }
  return a.length === b.length ? null : { offset: length };
}

/** A short, printable view of `buffer` around `offset`. */
function excerpt(buffer, offset) {
  const start = Math.max(0, offset - 40);
  return JSON.stringify(buffer.subarray(start, offset + 40).toString('latin1'));
}

/**
 * Parse a SHA256SUMS.txt in coreutils format (`<sha256>  <name>`, or
 * `<sha256> *<name>` in binary mode) into a Map of name to hash. Blank lines
 * are skipped; anything else throws.
 */
export function parseSums(text) {
  const sums = new Map();
  text.split('\n').forEach((line, index) => {
    if (line.trim() === '') return;
    const match = SUMS_LINE.exec(line.replace(/\r$/, ''));
    if (!match) throw new Error(`malformed SHA256SUMS.txt line ${index + 1}: ${JSON.stringify(line)}`);
    sums.set(match[2], match[1]);
  });
  return sums;
}

/**
 * The build inputs present in `env` and in `root` that change the offline
 * files' bytes, one printable line each. A release build has none of them.
 *
 * - NODE_ENV other than `production`: Vite then builds React's development
 *   bundle. (`build:standalone` pins NODE_ENV=production, so this only bites
 *   a build run some other way.)
 * - Any VITE_ variable but VITE_BUILD_MODE (which `build:standalone` sets
 *   itself): Vite inlines those it is asked for, such as VITE_EDITOR_URL.
 * - Any `.env` file Vite would load from an app's root.
 */
export function buildInputs(env, root) {
  const found = [];
  if (env.NODE_ENV !== undefined && env.NODE_ENV !== 'production') found.push(`NODE_ENV=${env.NODE_ENV}`);
  for (const key of Object.keys(env).sort()) {
    if (key.startsWith('VITE_') && key !== 'VITE_BUILD_MODE') found.push(`${key}=${env[key]}`);
  }
  for (const dir of ENV_DIRS) {
    const abs = join(root, dir);
    if (!existsSync(abs)) continue;
    for (const file of readdirSync(abs).sort()) {
      if (file.startsWith('.env') && file !== '.env.example') found.push(`${dir}/${file} (an env file Vite loads)`);
    }
  }
  return found;
}

/** The app's version from its package.json in `root`. */
function appVersion(root, app) {
  return JSON.parse(readFileSync(join(root, 'apps', app, 'package.json'), 'utf8')).version;
}

/**
 * The umbrella release's version, exactly as standalone-release.yml's
 * "Determine version" step computes it: the higher of ESCAPECRAFT's and
 * ESCAPEARTIST's versions, compared on major.minor.patch with any prerelease
 * ignored, a tie going to ESCAPECRAFT. scripts/offline-docs.test.mjs runs the
 * workflow's own snippet against this.
 */
export function umbrellaVersion(root) {
  const craft = appVersion(root, 'craft');
  const artist = appVersion(root, 'artist');
  const parts = (v) => v.split('-')[0].split('.').map(Number);
  const [a, b] = [parts(craft), parts(artist)];
  return (a[0] - b[0] || a[1] - b[1] || a[2] - b[2]) >= 0 ? craft : artist;
}

/** The built file's bytes, or null when the checkout has not been built. */
function readBuild(root, build) {
  const path = join(root, build.output);
  return existsSync(path) ? readFileSync(path) : null;
}

const notBuilt = (root, build) =>
  `${build.name}: ${join(root, build.output)} does not exist; run pnpm build:standalone in ${root} first`;

/** Compare both builds in two checkouts. Returns { ok, lines }. */
export function compareCheckouts(rootA, rootB) {
  const lines = [];
  let ok = true;
  for (const build of BUILDS) {
    const a = readBuild(rootA, build);
    const b = readBuild(rootB, build);
    if (!a || !b) {
      ok = false;
      if (!a) lines.push(notBuilt(rootA, build));
      if (!b) lines.push(notBuilt(rootB, build));
      continue;
    }
    const diff = firstDifference(a, b);
    if (!diff) {
      lines.push(`${build.name}: identical, sha256 ${sha256(a)} (${a.length} bytes)`);
      continue;
    }
    ok = false;
    lines.push(
      `${build.name}: DIFFERENT, first difference at offset ${diff.offset}`,
      `  ${rootA}: sha256 ${sha256(a)} (${a.length} bytes) ${excerpt(a, diff.offset)}`,
      `  ${rootB}: sha256 ${sha256(b)} (${b.length} bytes) ${excerpt(b, diff.offset)}`
    );
  }
  return { ok, lines };
}

/**
 * Compare both builds in `root` against a release's SHA256SUMS.txt text.
 * Returns { ok, lines }. Throws on a malformed SHA256SUMS.txt.
 */
export function compareWithSums(root, sumsText) {
  const sums = parseSums(sumsText);
  const lines = [];
  let ok = true;
  for (const build of BUILDS) {
    const bytes = readBuild(root, build);
    if (!bytes) {
      ok = false;
      lines.push(notBuilt(root, build));
      continue;
    }
    const actual = sha256(bytes);
    const version = build.app === null ? umbrellaVersion(root) : appVersion(root, build.app);
    const versioned = `${build.name}-${version}.html`;
    const latest = `${build.name}-latest.html`;
    for (const name of [versioned, latest]) {
      const expected = sums.get(name);
      if (expected === undefined) {
        if (name === latest) continue;
        ok = false;
        lines.push(`${name}: not listed in SHA256SUMS.txt (rebuilt sha256 ${actual}); is this the release's commit?`);
      } else if (expected === actual) {
        lines.push(`${name}: match, sha256 ${actual}`);
      } else {
        ok = false;
        lines.push(`${name}: DIFFERS, release sha256 ${expected}, rebuilt sha256 ${actual}`);
      }
    }
  }
  return { ok, lines };
}

const USAGE = [
  'usage: node scripts/compare-builds.mjs <checkout-a> <checkout-b>',
  '       node scripts/compare-builds.mjs --sums <SHA256SUMS.txt> [<checkout>]',
].join('\n');

/** The command line. Returns the exit status. */
export function main(argv, { env = process.env, log = console.log, error = console.error } = {}) {
  let result;
  let root;
  if (argv[0] === '--sums') {
    if (argv.length < 2 || argv.length > 3) {
      error(USAGE);
      return 2;
    }
    root = resolve(argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..'));
    try {
      result = compareWithSums(root, readFileSync(argv[1], 'utf8'));
    } catch (err) {
      error(`compare-builds: ${err.message}`);
      return 2;
    }
  } else if (argv.length === 2 && !argv[0].startsWith('-')) {
    result = compareCheckouts(resolve(argv[0]), resolve(argv[1]));
  } else {
    error(USAGE);
    return 2;
  }

  for (const line of result.lines) log(line);
  if (result.ok) {
    log('Every offline build is byte-for-byte identical.');
    return 0;
  }
  error('compare-builds: the offline builds are not byte-for-byte identical (see above).');
  if (root) {
    const inputs = buildInputs(env, root);
    if (inputs.length > 0) {
      error('These build inputs are set here and change the bytes; a release build has none of them:');
      for (const input of inputs) error(`  ${input}`);
    }
  }
  return 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}

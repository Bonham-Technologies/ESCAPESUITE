#!/usr/bin/env node
/**
 * Every release cuts a new umbrella `v<version>` GitHub release (ESCSUITE-595).
 *
 * `standalone-release.yml` publishes the offline builds and the headless
 * render kit's tarball on one umbrella release, `v<version>`, named after the
 * higher of the ESCAPECRAFT and ESCAPEARTIST versions, and skips a version
 * that already has one. GitHub releases are immutable here, so the
 * per-package releases carry no files. A release that bumps neither app (the
 * kit or ESCAPEPLAN alone) therefore used to put the kit's tarball on no
 * release at all until the next app release.
 *
 * The release PR's version script runs this first:
 *
 *   node scripts/release-umbrella-bump.mjs && changeset version && node scripts/changelog-rollup.mjs
 *
 * It asks changesets for the release plan of the pending changesets
 * (`changeset status --output`, so linked versions and dependents count as
 * `changeset version` will apply them). When something is released but the
 * higher app version would stay where it is, it writes one more changeset,
 * `.changeset/umbrella-release.md`, releasing ESCAPEARTIST as a patch with a
 * one-line changelog entry saying nothing in ESCAPEARTIST changed. ESCAPEARTIST
 * is the app the kit bundles. `changeset version` consumes that changeset in
 * the same run, so it is never committed. A shared-only release needs nothing:
 * changesets already releases the apps that depend on it.
 *
 * It does nothing with no changesets, in pre mode (`.changeset/pre.json`), or
 * when the plan already moves the umbrella version; running it twice adds the
 * changeset once. It fails if the plan still leaves the umbrella version
 * where it is after adding the changeset.
 *
 * `--root <dir>` points it at another checkout (the tests use it). Tests in
 * `scripts/release-umbrella-bump.test.mjs`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { leftoverChangesets, readWorkspacePackages } from './release-untagged.mjs';

const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

/** The two apps whose higher version names the umbrella release. */
export const UMBRELLA_APPS = ['@escapesuite/craft', '@escapesuite/artist'];
/** The app re-released when nothing else would move the umbrella version. */
export const RERELEASED_APP = '@escapesuite/artist';
/** The changeset this script writes, under `.changeset/`. */
export const GENERATED_CHANGESET = 'umbrella-release.md';

// How the changelog line names what was released. Shared never needs it
// (its dependents are released with it), but it is named in case.
const DISPLAY_NAMES = {
  '@escapesuite/plan': 'ESCAPEPLAN',
  '@escapesuite/craft': 'ESCAPECRAFT',
  '@escapesuite/artist': 'ESCAPEARTIST',
  '@escapesuite/shared': 'the shared library',
  '@escapesuite/headless-artist': 'the headless render kit',
};

/** Semver precedence of two plain versions (`1.2.3` or `1.2.3-pre.0`; build metadata ignored). */
export function compareVersions(a, b) {
  const split = (version) => {
    const [core, pre] = version.split('+')[0].split(/-(.*)/s);
    return { core: core.split('.').map(Number), pre: pre ? pre.split('.') : [] };
  };
  const [x, y] = [split(a), split(b)];
  for (let i = 0; i < 3; i++) {
    if (x.core[i] !== y.core[i]) return x.core[i] - y.core[i];
  }
  if (x.pre.length === 0 || y.pre.length === 0) return y.pre.length - x.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    if (x.pre[i] === undefined) return -1;
    if (y.pre[i] === undefined) return 1;
    if (x.pre[i] === y.pre[i]) continue;
    const [m, n] = [/^\d+$/.test(x.pre[i]), /^\d+$/.test(y.pre[i])];
    if (m && n) return Number(x.pre[i]) - Number(y.pre[i]);
    if (m !== n) return m ? -1 : 1;
    return x.pre[i] < y.pre[i] ? -1 : 1;
  }
  return 0;
}

const higher = (versions) => versions.reduce((max, version) => (compareVersions(version, max) > 0 ? version : max));

/**
 * Whether ESCAPEARTIST must be re-released so the umbrella version rises.
 *
 * `releasePlan` is `changeset status --output`'s JSON (its `releases`, each
 * `{ name, type, oldVersion, newVersion }`); `current` maps each umbrella app
 * to its version now. Returns `null` when nothing is released or the higher
 * app version already rises, otherwise `{ alongside }`: the released packages,
 * sorted, for the changelog line.
 */
export function planUmbrellaBump(releasePlan, current) {
  const released = releasePlan.releases.filter((entry) => entry.type !== 'none' && entry.newVersion !== entry.oldVersion);
  if (released.length === 0) return null;
  const before = higher(UMBRELLA_APPS.map((name) => current[name]));
  const after = higher(
    UMBRELLA_APPS.map((name) => released.find((entry) => entry.name === name)?.newVersion ?? current[name])
  );
  if (compareVersions(after, before) > 0) return null;
  return { alongside: released.map((entry) => entry.name).sort() };
}

/** The generated changeset's summary: one plain sentence, public in ESCAPEARTIST's changelog and release notes. */
export function changesetText(alongside) {
  const names = [...new Set(alongside.map((name) => DISPLAY_NAMES[name] ?? name))]
    // Product names first, then the rest, each group in alphabetical order.
    .sort((a, b) => Number(a.startsWith('the ')) - Number(b.startsWith('the ')) || a.localeCompare(b));
  const list = names.length <= 2 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
  return `No changes to ${DISPLAY_NAMES[RERELEASED_APP]}; re-released alongside ${list}.`;
}

/** The generated changeset file's text. */
export function changesetFile(alongside) {
  return `---\n"${RERELEASED_APP}": patch\n---\n\n${changesetText(alongside)}\n`;
}

/** The release plan `changeset version` would apply at `root`, from `changeset status --output`. */
export function readReleasePlan(root) {
  const bin = createRequire(import.meta.url).resolve('@changesets/cli/bin.js');
  const dir = mkdtempSync(join(tmpdir(), 'release-plan-'));
  try {
    const output = join(dir, 'release-plan.json');
    const result = spawnSync(process.execPath, [bin, 'status', '--output', output], {
      cwd: root,
      encoding: 'utf8',
      timeout: 120_000,
    });
    if (result.status !== 0) {
      throw new Error(`release-umbrella-bump: changeset status failed:\n${result.stdout}\n${result.stderr}`);
    }
    return JSON.parse(readFileSync(output, 'utf8'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function currentAppVersions(root) {
  const packages = readWorkspacePackages(root);
  return Object.fromEntries(
    UMBRELLA_APPS.map((name) => {
      const pkg = packages.find((entry) => entry.name === name);
      if (!pkg?.version) throw new Error(`release-umbrella-bump: no version for ${name}`);
      return [name, pkg.version];
    })
  );
}

/** Adds the generated changeset at `root` when the release would not move the umbrella version. */
export function ensureUmbrellaBump(root, readPlan = readReleasePlan) {
  if (existsSync(join(root, '.changeset', 'pre.json'))) {
    return { added: false, reason: 'pre mode: the umbrella release is left to the release itself' };
  }
  if (leftoverChangesets(root).length === 0) return { added: false, reason: 'no changesets' };

  const current = currentAppVersions(root);
  const needed = planUmbrellaBump(readPlan(root), current);
  if (!needed) return { added: false, reason: 'the release already moves the umbrella version' };

  writeFileSync(join(root, '.changeset', GENERATED_CHANGESET), changesetFile(needed.alongside));
  if (planUmbrellaBump(readPlan(root), current)) {
    throw new Error(
      `release-umbrella-bump: .changeset/${GENERATED_CHANGESET} did not move the umbrella version; check .changeset/config.json`
    );
  }
  return { added: true, alongside: needed.alongside };
}

function main(argv) {
  let root = REPO_ROOT;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--root' && argv[i + 1] !== undefined) root = argv[++i];
    else throw new Error(`release-umbrella-bump: unknown or incomplete argument ${argv[i]}`);
  }
  const result = ensureUmbrellaBump(root);
  console.log(
    result.added
      ? `Added .changeset/${GENERATED_CHANGESET}: ${RERELEASED_APP} is re-released so the umbrella release ` +
          `v<version> is new (released: ${result.alongside.join(', ')}).`
      : `No umbrella changeset needed (${result.reason}).`
  );
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2));
}

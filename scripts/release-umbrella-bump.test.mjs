/**
 * Tests for `release-umbrella-bump.mjs` (ESCSUITE-595): every release that
 * bumps any package cuts a new umbrella `v<version>` GitHub release, so the
 * headless render kit's tarball always ships on one.
 *
 * `standalone-release.yml` names the umbrella release after the higher of the
 * ESCAPECRAFT and ESCAPEARTIST versions and skips a version that already has
 * one. The script runs before `changeset version` and, when the pending
 * changesets would leave that higher version where it is, adds a changeset
 * that releases ESCAPEARTIST too. These tests check the decision on release
 * plans, then run the script and the real `changeset version` on small git
 * repositories shaped like this one.
 *
 * Node's built-in runner, no dependencies beyond the repository's own
 * `@changesets/cli`:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import {
  GENERATED_CHANGESET,
  changesetText,
  compareVersions,
  planUmbrellaBump,
} from './release-umbrella-bump.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const SCRIPT = join(here, 'release-umbrella-bump.mjs');
const CHANGESET_BIN = createRequire(import.meta.url).resolve('@changesets/cli/bin.js');

const tmpDirs = [];
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

const KIT = '@escapesuite/headless-artist';
const PLAN = '@escapesuite/plan';
const CRAFT = '@escapesuite/craft';
const ARTIST = '@escapesuite/artist';
const SHARED = '@escapesuite/shared';

const release = (name, type, oldVersion, newVersion) => ({ name, type, oldVersion, newVersion, changesets: [] });

// --- The decision, on release plans -----------------------------------------

test('compares versions numerically, a prerelease below its release', () => {
  assert.ok(compareVersions('2.10.0', '2.9.0') > 0);
  assert.ok(compareVersions('2.22.1', '2.22.0') > 0);
  assert.equal(compareVersions('2.22.0', '2.22.0'), 0);
  assert.ok(compareVersions('2.23.0-next.0', '2.23.0') < 0);
});

test('a kit-only release re-releases ESCAPEARTIST, so the umbrella version rises', () => {
  const plan = { releases: [release(KIT, 'minor', '0.8.1', '0.9.0')] };
  assert.deepEqual(planUmbrellaBump(plan, { [CRAFT]: '2.22.0', [ARTIST]: '2.22.0' }), { alongside: [KIT] });
});

test('a plan-only release re-releases ESCAPEARTIST too, even when plan moves past the apps', () => {
  // Linked: plan takes the group's highest version (craft's 2.23.4) plus a
  // patch, but neither app moves, so the umbrella would stay at 2.23.4.
  const plan = { releases: [release(PLAN, 'patch', '2.23.4', '2.23.5')] };
  assert.deepEqual(planUmbrellaBump(plan, { [CRAFT]: '2.23.4', [ARTIST]: '2.22.0' }), { alongside: [PLAN] });
});

test('a release that already moves the higher app version adds nothing', () => {
  // plan minor + artist patch: linked, so artist takes 2.23.0.
  const linkedMinor = {
    releases: [release(PLAN, 'minor', '2.22.0', '2.23.0'), release(ARTIST, 'patch', '2.22.0', '2.23.0')],
  };
  assert.equal(planUmbrellaBump(linkedMinor, { [CRAFT]: '2.22.0', [ARTIST]: '2.22.0' }), null);
  // craft ahead at 2.23.4 + artist patch: artist takes 2.23.5.
  const craftAhead = { releases: [release(ARTIST, 'patch', '2.22.0', '2.23.5')] };
  assert.equal(planUmbrellaBump(craftAhead, { [CRAFT]: '2.23.4', [ARTIST]: '2.22.0' }), null);
});

test('a shared-only release adds nothing: changesets already releases the apps that depend on it', () => {
  const plan = {
    releases: [
      release(SHARED, 'patch', '1.6.0', '1.6.1'),
      release(ARTIST, 'patch', '2.22.0', '2.22.1'),
      release(CRAFT, 'patch', '2.22.0', '2.22.1'),
      release(PLAN, 'patch', '2.22.0', '2.22.1'),
    ],
  };
  assert.equal(planUmbrellaBump(plan, { [CRAFT]: '2.22.0', [ARTIST]: '2.22.0' }), null);
});

test('a bump of only the lower app, which leaves the umbrella version where it is, re-releases ESCAPEARTIST', () => {
  // Not reachable with the linked group, but the rule is "the umbrella rises".
  const plan = { releases: [release(CRAFT, 'patch', '2.21.0', '2.21.1')] };
  assert.deepEqual(planUmbrellaBump(plan, { [CRAFT]: '2.21.0', [ARTIST]: '2.22.0' }), { alongside: [CRAFT] });
});

test('nothing to release, or only `none` bumps, adds nothing', () => {
  assert.equal(planUmbrellaBump({ releases: [] }, { [CRAFT]: '2.22.0', [ARTIST]: '2.22.0' }), null);
  const none = { releases: [release(ARTIST, 'none', '2.22.0', '2.22.0')] };
  assert.equal(planUmbrellaBump(none, { [CRAFT]: '2.22.0', [ARTIST]: '2.22.0' }), null);
});

test('an app marked `none` next to a kit bump still re-releases ESCAPEARTIST', () => {
  const plan = { releases: [release(ARTIST, 'none', '2.22.0', '2.22.0'), release(KIT, 'patch', '0.8.1', '0.8.2')] };
  assert.deepEqual(planUmbrellaBump(plan, { [CRAFT]: '2.22.0', [ARTIST]: '2.22.0' }), { alongside: [KIT] });
});

test('the generated changelog line is one plain sentence naming what was released', () => {
  assert.equal(changesetText([KIT]), 'No changes to ESCAPEARTIST; re-released alongside the headless render kit.');
  assert.equal(changesetText([PLAN]), 'No changes to ESCAPEARTIST; re-released alongside ESCAPEPLAN.');
  assert.equal(
    changesetText([KIT, PLAN]),
    'No changes to ESCAPEARTIST; re-released alongside ESCAPEPLAN and the headless render kit.'
  );
});

// --- The script and the real `changeset version`, on git fixtures ----------

const WORKSPACE = `packages:
  - "apps/*"
  - "packages/*"
  - "services/*"
`;

const SHARED_DEP = { dependencies: { [SHARED]: 'workspace:*' } };

/** A git repository shaped like this one, with `v<umbrella>` and the package tags on its head. */
function repoLike({ craft = '2.22.0', artist = '2.22.0', plan = '2.22.0', changesets = {}, extra = {} } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'release-umbrella-bump-'));
  tmpDirs.push(root);
  const files = {
    'package.json': { name: 'escapesuite', private: true, version: '1.0.0' },
    'pnpm-workspace.yaml': WORKSPACE,
    // As this repository's config, but with no changelog generator: the
    // fixture has no node_modules to load one from.
    '.changeset/config.json': {
      ...JSON.parse(readFileSync(join(repoRoot, '.changeset/config.json'), 'utf8')),
      changelog: false,
    },
    '.changeset/README.md': '# Changesets\n',
    'apps/plan/package.json': { name: PLAN, private: true, version: plan, ...SHARED_DEP },
    'apps/craft/package.json': { name: CRAFT, private: true, version: craft, ...SHARED_DEP },
    'apps/artist/package.json': { name: ARTIST, private: true, version: artist, ...SHARED_DEP },
    'apps/e2e/package.json': { name: '@escapesuite/e2e', private: true, version: '1.0.0' },
    'packages/shared/package.json': { name: SHARED, private: true, version: '1.6.0' },
    'services/headless-artist/package.json': { name: KIT, private: true, version: '0.8.1' },
    ...Object.fromEntries(Object.entries(changesets).map(([name, text]) => [`.changeset/${name}`, text])),
    ...extra,
  };
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), typeof text === 'string' ? text : `${JSON.stringify(text, null, 2)}\n`);
  }
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, stdio: 'pipe' });
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');
  git('tag', `v${compareVersions(craft, artist) >= 0 ? craft : artist}`);
  return root;
}

const changeset = (bumps, summary = 'A change.') =>
  `---\n${Object.entries(bumps).map(([name, type]) => `"${name}": ${type}`).join('\n')}\n---\n\n${summary}\n`;

function runScript(root) {
  return spawnSync(process.execPath, [SCRIPT, '--root', root], { encoding: 'utf8' });
}

function changesetVersion(root) {
  const result = spawnSync(process.execPath, [CHANGESET_BIN, 'version'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, `changeset version failed:\n${result.stdout}\n${result.stderr}`);
}

const versionOf = (root, dir) => JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')).version;
const umbrellaOf = (root) => {
  const [craft, artist] = [versionOf(root, 'apps/craft'), versionOf(root, 'apps/artist')];
  return compareVersions(craft, artist) >= 0 ? craft : artist;
};
const umbrellaTags = (root) =>
  execFileSync('git', ['tag', '--list', 'v*'], { cwd: root, encoding: 'utf8' }).split('\n').filter(Boolean);
const generated = (root) => join(root, '.changeset', GENERATED_CHANGESET);

/** Versions the fixture and checks the umbrella release it would cut is a new one. */
function assertNewUmbrella(root, before) {
  changesetVersion(root);
  const after = umbrellaOf(root);
  assert.ok(compareVersions(after, before) > 0, `the umbrella version rose from ${before} (now ${after})`);
  assert.ok(!umbrellaTags(root).includes(`v${after}`), `v${after} is a new umbrella release`);
  assert.ok(!existsSync(generated(root)), 'changeset version consumed the generated changeset');
  return after;
}

test('CLI: a kit-only release gets an ESCAPEARTIST patch, and changeset version cuts a new umbrella with the kit', () => {
  const root = repoLike({ changesets: { 'escsuite-1-kit.md': changeset({ [KIT]: 'minor' }) } });
  const result = runScript(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(
    readFileSync(generated(root), 'utf8'),
    changeset({ [ARTIST]: 'patch' }, 'No changes to ESCAPEARTIST; re-released alongside the headless render kit.')
  );
  assert.equal(assertNewUmbrella(root, '2.22.0'), '2.22.1');
  assert.equal(versionOf(root, 'services/headless-artist'), '0.9.0');
  assert.equal(versionOf(root, 'apps/craft'), '2.22.0');
});

test('CLI: a plan-only release with craft ahead still moves the umbrella', () => {
  const root = repoLike({
    craft: '2.23.4',
    artist: '2.22.0',
    plan: '2.23.4',
    changesets: { 'escsuite-2-plan.md': changeset({ [PLAN]: 'patch' }) },
  });
  const result = runScript(root);
  assert.equal(result.status, 0, result.stderr);
  assert.match(readFileSync(generated(root), 'utf8'), /re-released alongside ESCAPEPLAN\./);
  assert.equal(assertNewUmbrella(root, '2.23.4'), '2.23.5');
});

test('CLI: a shared-only release needs nothing added; its dependents move the umbrella', () => {
  const root = repoLike({ changesets: { 'escsuite-3-shared.md': changeset({ [SHARED]: 'patch' }) } });
  const result = runScript(root);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(generated(root)), 'no changeset added');
  assert.equal(assertNewUmbrella(root, '2.22.0'), '2.22.1');
});

test('CLI: a release that already bumps an app needs nothing added', () => {
  const root = repoLike({
    changesets: {
      'escsuite-4-kit.md': changeset({ [KIT]: 'patch' }),
      'escsuite-5-plan.md': changeset({ [PLAN]: 'minor' }),
      'escsuite-6-artist.md': changeset({ [ARTIST]: 'patch' }),
    },
  });
  const result = runScript(root);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(generated(root)), 'no changeset added');
  assert.equal(assertNewUmbrella(root, '2.22.0'), '2.23.0');
});

test('CLI: running it twice adds the changeset once', () => {
  const root = repoLike({ changesets: { 'escsuite-7-kit.md': changeset({ [KIT]: 'patch' }) } });
  assert.equal(runScript(root).status, 0);
  const first = readFileSync(generated(root), 'utf8');
  const second = runScript(root);
  assert.equal(second.status, 0, second.stderr);
  assert.equal(readFileSync(generated(root), 'utf8'), first);
  assert.equal(readdirSync(join(root, '.changeset')).filter((name) => name.endsWith('.md')).length, 3);
});

test('CLI: no changesets, or pre mode, adds nothing', () => {
  const empty = repoLike();
  const result = runScript(empty);
  assert.equal(result.status, 0, result.stderr);
  assert.ok(!existsSync(generated(empty)));

  const pre = repoLike({
    changesets: { 'escsuite-8-kit.md': changeset({ [KIT]: 'patch' }) },
    extra: { '.changeset/pre.json': { mode: 'pre', tag: 'next', initialVersions: {}, changesets: [] } },
  });
  const preResult = runScript(pre);
  assert.equal(preResult.status, 0, preResult.stderr);
  assert.ok(!existsSync(generated(pre)));
});

// --- The wiring -------------------------------------------------------------

test('the version script runs the umbrella bump before changeset version, then the roll-up', () => {
  const pkg = JSON.parse(readFileSync(join(repoRoot, 'package.json'), 'utf8'));
  assert.equal(
    pkg.scripts['changeset:version'],
    'node scripts/release-umbrella-bump.mjs && changeset version && node scripts/changelog-rollup.mjs'
  );
  assert.match(pkg.scripts.release, /^pnpm changeset:version && /);
});

test('release.yml versions the release PR through that script', () => {
  const releaseYml = readFileSync(join(repoRoot, '.github/workflows/release.yml'), 'utf8');
  assert.match(releaseYml, /^\s+version-script: pnpm changeset:version\s*$/m);
});

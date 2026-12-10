/**
 * Unit tests for `release-untagged.mjs` (ESCSUITE-575): how the Release
 * workflow tells the release PR's merge (a workspace package version with no
 * `<name>@<version>` git tag yet) from any other push to `main`.
 *
 * The package filter must match `changeset git-tag`'s exactly
 * (`@changesets/should-skip-package` with `.changeset/config.json`'s `ignore`
 * and `privatePackages.tag`), or the workflow would wait for a tag changesets
 * never creates, or skip one it would.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, test } from 'node:test';

import {
  countsForTag,
  leftoverChangesets,
  moveLeftoverChangesets,
  readChangesetConfig,
  readWorkspaceGlobs,
  readWorkspacePackages,
  untaggedPackages,
} from './release-untagged.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const SCRIPT = join(here, 'release-untagged.mjs');

const tmpDirs = [];
after(() => {
  for (const dir of tmpDirs) rmSync(dir, { recursive: true, force: true });
});

function fixture(files) {
  const root = mkdtempSync(join(tmpdir(), 'release-untagged-'));
  tmpDirs.push(root);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), typeof text === 'string' ? text : JSON.stringify(text, null, 2));
  }
  return root;
}

const WORKSPACE = `packages:
  - "apps/*"
  - 'packages/*'
  - services/*
`;

/** A workspace shaped like this repository's. */
function repoLike(extra = {}) {
  return fixture({
    'package.json': { name: 'escapesuite', private: true, version: '1.0.0' },
    'pnpm-workspace.yaml': WORKSPACE,
    '.changeset/config.json': { ignore: ['@escapesuite/e2e'], privatePackages: { version: true, tag: true } },
    '.changeset/README.md': '# Changesets\n',
    'apps/craft/package.json': { name: '@escapesuite/craft', private: true, version: '2.22.0' },
    'apps/e2e/package.json': { name: '@escapesuite/e2e', private: true, version: '1.0.0' },
    'packages/shared/package.json': { name: '@escapesuite/shared', private: true, version: '1.6.0' },
    'services/headless-artist/package.json': {
      name: '@escapesuite/headless-artist',
      private: true,
      version: '0.8.1',
    },
    ...extra,
  });
}

const ALL_TAGGED = [
  '@escapesuite/craft@2.22.0',
  '@escapesuite/shared@1.6.0',
  '@escapesuite/headless-artist@0.8.1',
  'v2.22.0',
];

test('reads every workspace glob from pnpm-workspace.yaml, quoted or not', () => {
  const root = fixture({ 'pnpm-workspace.yaml': `# comment\n${WORKSPACE}\nonlyBuiltDependencies:\n  - esbuild\n` });
  assert.deepEqual(readWorkspaceGlobs(root), ['apps/*', 'packages/*', 'services/*']);
});

test("this repository's workspace globs cover apps, packages and services", () => {
  assert.deepEqual(readWorkspaceGlobs(repoRoot), ['apps/*', 'packages/*', 'services/*']);
});

test('lists the packages under every glob, never the root package or a directory without package.json', () => {
  const root = repoLike({ 'apps/notes/README.md': 'no package here\n' });
  const names = readWorkspacePackages(root).map((pkg) => pkg.name).sort();
  assert.deepEqual(names, [
    '@escapesuite/craft',
    '@escapesuite/e2e',
    '@escapesuite/headless-artist',
    '@escapesuite/shared',
  ]);
});

test("finds this repository's six workspace packages, headless-artist under services included", () => {
  const names = readWorkspacePackages(repoRoot).map((pkg) => pkg.name).sort();
  assert.deepEqual(names, [
    '@escapesuite/artist',
    '@escapesuite/craft',
    '@escapesuite/e2e',
    '@escapesuite/headless-artist',
    '@escapesuite/plan',
    '@escapesuite/shared',
  ]);
});

test('an ignored package never counts, even private with privatePackages.tag true', () => {
  const config = { ignore: ['@escapesuite/e2e'], privatePackagesTag: true };
  assert.equal(countsForTag({ name: '@escapesuite/e2e', private: true, version: '1.0.0' }, config), false);
  assert.equal(countsForTag({ name: '@escapesuite/e2e', private: false, version: '1.0.0' }, config), false);
  assert.equal(countsForTag({ name: '@escapesuite/craft', private: true, version: '2.22.0' }, config), true);
});

test('a private package counts only when privatePackages.tag is true', () => {
  const pkg = { name: 'a', private: true, version: '1.0.0' };
  assert.equal(countsForTag(pkg, { ignore: [], privatePackagesTag: false }), false);
  assert.equal(countsForTag(pkg, { ignore: [], privatePackagesTag: true }), true);
  // A public package counts whatever privatePackages says.
  assert.equal(countsForTag({ ...pkg, private: false }, { ignore: [], privatePackagesTag: false }), true);
});

test('a package with no version never counts', () => {
  const config = { ignore: [], privatePackagesTag: true };
  assert.equal(countsForTag({ name: 'a', private: false, version: undefined }, config), false);
  assert.equal(countsForTag({ name: 'a', private: false, version: '' }, config), false);
});

test('reads privatePackages.tag the way @changesets/config normalises it', () => {
  const tagOf = (privatePackages) => {
    const config = privatePackages === undefined ? {} : { privatePackages };
    return readChangesetConfig(fixture({ '.changeset/config.json': config }), []).privatePackagesTag;
  };
  assert.equal(tagOf(undefined), false, 'absent means false');
  assert.equal(tagOf(true), true);
  assert.equal(tagOf(false), false);
  assert.equal(tagOf({ version: true }), false, 'an object without tag means false');
  assert.equal(tagOf({ version: true, tag: true }), true);
  assert.equal(tagOf({ version: true, tag: false }), false);
});

test("reads this repository's config: e2e ignored, private packages tagged", () => {
  const names = readWorkspacePackages(repoRoot).map((pkg) => pkg.name);
  const config = readChangesetConfig(repoRoot, names);
  assert.deepEqual(config.ignore, ['@escapesuite/e2e']);
  assert.equal(config.privatePackagesTag, true);
});

test('matches ignore globs against package names, negations included, as @changesets/config does', () => {
  const names = ['@scope/a', '@scope/b', '@other/c'];
  const ignoreOf = (ignore) =>
    readChangesetConfig(fixture({ '.changeset/config.json': { ignore } }), names).ignore;
  assert.deepEqual(ignoreOf(['@scope/*']), ['@scope/a', '@scope/b']);
  assert.deepEqual(ignoreOf(['@scope/*', '!@scope/b']), ['@scope/a']);
  assert.deepEqual(ignoreOf(['@other/c']), ['@other/c']);
  assert.deepEqual(ignoreOf([]), []);
  assert.throws(() => ignoreOf(['@scope/{a,b}']), /unsupported/);
});

test('nothing is untagged when every counted version has its tag', () => {
  const root = repoLike();
  assert.deepEqual(untaggedPackages(root, ALL_TAGGED), []);
});

test('the ignored e2e package never counts, though its version has no tag', () => {
  const root = repoLike();
  const untagged = untaggedPackages(root, ALL_TAGGED);
  assert.ok(!untagged.some((pkg) => pkg.name === '@escapesuite/e2e'));
});

test('a bumped version without its tag is untagged, named as changeset git-tag names it', () => {
  const root = repoLike({
    'apps/craft/package.json': { name: '@escapesuite/craft', private: true, version: '2.23.0' },
  });
  assert.deepEqual(untaggedPackages(root, new Set(ALL_TAGGED)), [
    { name: '@escapesuite/craft', version: '2.23.0', tag: '@escapesuite/craft@2.23.0' },
  ]);
});

test('lists the changesets changesets/action would read, never README.md, config.json or dotfiles', () => {
  const root = repoLike({
    '.changeset/escsuite-1-a.md': '---\n"@escapesuite/craft": patch\n---\n\nA.\n',
    '.changeset/escsuite-2-b.md': '---\n"@escapesuite/shared": minor\n---\n\nB.\n',
    '.changeset/readme.MD': 'not a changeset\n',
    '.changeset/AGENTS.md': 'not a changeset\n',
    '.changeset/.hidden.md': 'not a changeset\n',
    '.changeset/notes.txt': 'not a changeset\n',
  });
  assert.deepEqual(leftoverChangesets(root), ['escsuite-1-a.md', 'escsuite-2-b.md']);
});

test('moves the leftover changesets out of .changeset and keeps README.md and config.json', () => {
  const root = repoLike({ '.changeset/escsuite-1-a.md': '---\n"@escapesuite/craft": patch\n---\n\nA.\n' });
  const stash = join(mkdtempSync(join(tmpdir(), 'release-untagged-stash-')), 'leftover');
  tmpDirs.push(dirname(stash));
  assert.deepEqual(moveLeftoverChangesets(root, stash), ['escsuite-1-a.md']);
  assert.deepEqual(readdirSync(join(root, '.changeset')).sort(), ['README.md', 'config.json']);
  assert.ok(existsSync(join(stash, 'escsuite-1-a.md')));
});

test('reads pre mode\'s .changeset/pre/*.md too, as @changesets/read does, and moves them aside', () => {
  const root = repoLike({
    '.changeset/escsuite-1-a.md': '---\n"@escapesuite/craft": patch\n---\n\nA.\n',
    '.changeset/pre/escsuite-0-b.md': '---\n"@escapesuite/shared": patch\n---\n\nB.\n',
    '.changeset/pre/README.md': 'not a changeset\n',
  });
  assert.deepEqual(leftoverChangesets(root), ['escsuite-1-a.md', 'pre/escsuite-0-b.md']);
  const stash = join(mkdtempSync(join(tmpdir(), 'release-untagged-stash-')), 'leftover');
  tmpDirs.push(dirname(stash));
  assert.deepEqual(moveLeftoverChangesets(root, stash), ['escsuite-1-a.md', 'pre/escsuite-0-b.md']);
  assert.deepEqual(leftoverChangesets(root), []);
  assert.ok(existsSync(join(stash, 'pre', 'escsuite-0-b.md')));
});

test('a package counts as private on any truthy "private", as should-skip-package reads it', () => {
  const root = repoLike({
    'packages/shared/package.json': { name: '@escapesuite/shared', private: 'true', version: '1.6.0' },
  });
  const shared = readWorkspacePackages(root).find((pkg) => pkg.name === '@escapesuite/shared');
  assert.equal(shared.private, true);
});

/** A committed git repository at `root`, with `tags` on its head. */
function gitInit(root, tags) {
  const git = (...args) =>
    execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], {
      cwd: root,
      stdio: 'pipe',
    });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'fixture');
  for (const tag of tags) git('tag', tag);
}

function runCli(root, args) {
  const output = join(root, '..', `${root.split('/').pop()}-output`);
  writeFileSync(output, '');
  const result = spawnSync(process.execPath, [SCRIPT, '--root', root, ...args], {
    encoding: 'utf8',
    env: { ...process.env, GITHUB_OUTPUT: output },
  });
  return { ...result, output: readFileSync(output, 'utf8') };
}

test('CLI: an ordinary push writes untagged=false and leaves the changesets in place', () => {
  const root = repoLike({ '.changeset/escsuite-1-a.md': '---\n"@escapesuite/craft": patch\n---\n\nA.\n' });
  gitInit(root, ALL_TAGGED);
  const stash = join(root, '..', `${root.split('/').pop()}-stash`);
  const result = runCli(root, ['--move-leftovers-to', stash]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'untagged=false\n');
  assert.ok(existsSync(join(root, '.changeset/escsuite-1-a.md')));
  assert.ok(!existsSync(stash));
});

test('CLI: the release PR merge writes untagged=true and moves the leftover changesets aside', () => {
  const root = repoLike({
    'apps/craft/package.json': { name: '@escapesuite/craft', private: true, version: '2.23.0' },
    '.changeset/escsuite-9-late.md': '---\n"@escapesuite/shared": patch\n---\n\nLate.\n',
  });
  gitInit(root, ALL_TAGGED);
  const stash = join(root, '..', `${root.split('/').pop()}-stash`);
  tmpDirs.push(stash);
  const result = runCli(root, ['--move-leftovers-to', stash]);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'untagged=true\n');
  assert.match(result.stdout, /@escapesuite\/craft@2\.23\.0/);
  assert.ok(!existsSync(join(root, '.changeset/escsuite-9-late.md')));
  assert.ok(existsSync(join(stash, 'escsuite-9-late.md')));
});

test('CLI: a refresh run fails loudly when an untagged version sits under leftover changesets', () => {
  const root = repoLike({
    'apps/craft/package.json': { name: '@escapesuite/craft', private: true, version: '2.23.0' },
    '.changeset/escsuite-9-late.md': '---\n"@escapesuite/shared": patch\n---\n\nLate.\n',
  });
  gitInit(root, ALL_TAGGED);
  const result = runCli(root, ['--fail-if-stranded']);
  assert.notEqual(result.status, 0);
  assert.match(result.stdout, /::error/);
  assert.ok(existsSync(join(root, '.changeset/escsuite-9-late.md')), 'a refresh run moves nothing');
});

test('CLI: a refresh run passes when nothing is untagged, or when no changeset is left over', () => {
  const tagged = repoLike({ '.changeset/escsuite-1-a.md': '---\n"@escapesuite/craft": patch\n---\n\nA.\n' });
  gitInit(tagged, ALL_TAGGED);
  assert.equal(runCli(tagged, ['--fail-if-stranded']).status, 0);

  // changesets/action itself takes the publish path here: no changesets to version.
  const untaggedNoLeftovers = repoLike({
    'apps/craft/package.json': { name: '@escapesuite/craft', private: true, version: '2.23.0' },
  });
  gitInit(untaggedNoLeftovers, ALL_TAGGED);
  const result = runCli(untaggedNoLeftovers, ['--fail-if-stranded']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.output, 'untagged=true\n');
});

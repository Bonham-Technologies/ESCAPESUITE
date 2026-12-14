/**
 * Regression guard for ESCSUITE-563: the umbrella `v<version>` release carries
 * its build-provenance attestation as a release asset,
 * `ESCAPESUITE-v<version>.intoto.jsonl`. It is the Sigstore bundle
 * actions/attest-build-provenance wrote for its one attestation over every
 * staged asset, so a user can check any file with
 * `gh attestation verify <file> --bundle <bundle>` without GitHub's
 * attestation API, and OpenSSF Scorecard's Signed-Releases check finds
 * provenance on the release itself.
 *
 * The bundle stays outside release-assets/: it is not in SHA256SUMS.txt and
 * has no attestation of its own (it is the attestation). The repository has
 * immutable releases on, so it must go in the one `gh release create`, never
 * a later upload. verify-release-assets.sh then requires it
 * (`--require-bundle`) and checks every asset against it as well as against
 * the API.
 *
 * Like release-verification.test.mjs, this greps the workflow YAML; it cannot
 * run a release. scripts/verify-release-assets.test.mjs tests the script.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const standaloneReleaseYml = read('.github/workflows/standalone-release.yml');

const BUNDLE = 'ESCAPESUITE-v${VERSION}.intoto.jsonl';
const PUBLISH_ONLY = /^\s*if:\s*steps\.decide\.outputs\.publish == 'true'\s*$/m;

/** The text of one top-level job, from its key to the next job's key. */
function job(text, name) {
  const start = text.match(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(start, `expected a job named ${name}`);
  const rest = text.slice(start.index + start[0].length);
  const end = rest.match(/^ {2}\S.*:\s*$/m);
  return end ? rest.slice(0, end.index) : rest;
}

/** Every step of `jobText`, as `{ index, text }`, from its `- name:` line to the next. */
function steps(jobText) {
  const starts = [...jobText.matchAll(/^\s*- name:.*$/gm)];
  return starts.map((match, i) => ({
    index: match.index,
    text: jobText.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : jobText.length),
  }));
}

/** The `run: |` script of a step, without the YAML keys around it. */
function runScript(stepText) {
  const match = stepText.match(/^(\s*)run:\s*\|\s*\n((?:\1\s+.*\n?|\s*\n)*)/m);
  return match ? match[2] : '';
}

const release = job(standaloneReleaseYml, 'release');
const releaseSteps = steps(release);
const attest = releaseSteps.find(({ text }) => /uses:\s*actions\/attest-build-provenance@/.test(text));
const create = releaseSteps.find(({ text }) => /^\s*- name: Create release/.test(text));

test('the build-provenance attestation step has an id, so its bundle-path can be read', () => {
  assert.ok(attest, 'expected an actions/attest-build-provenance step in the release job');
  assert.match(attest.text, /^\s*id:\s*[A-Za-z0-9_-]+\s*$/m);
  assert.match(attest.text, /subject-path:\s*release-assets\/\*/);
});

test('a publish-only step copies the bundle outside release-assets/, through env, before the release is created', () => {
  const id = attest.text.match(/^\s*id:\s*([A-Za-z0-9_-]+)\s*$/m)?.[1];
  assert.ok(id, 'the attestation step needs an id');
  const bundleStep = releaseSteps.find(({ text }) => text.includes(`steps.${id}.outputs.bundle-path`));
  assert.ok(bundleStep, `expected a step that reads steps.${id}.outputs.bundle-path`);
  assert.ok(attest.index < bundleStep.index, 'the bundle exists only once the attestation step has run');
  assert.ok(bundleStep.index < create.index, 'the bundle must be in place before gh release create');
  assert.match(bundleStep.text, PUBLISH_ONLY, 'same if: as the publish steps');

  // The output reaches the script through env, never expanded inline (GA-8).
  const envName = bundleStep.text.match(
    new RegExp(`^\\s*([A-Z_][A-Z0-9_]*):\\s*\\$\\{\\{\\s*steps\\.${id}\\.outputs\\.bundle-path\\s*\\}\\}\\s*$`, 'm')
  )?.[1];
  assert.ok(envName, 'expected bundle-path in an env: entry');
  const script = runScript(bundleStep.text);
  assert.ok(script, 'expected a run: | script');
  assert.doesNotMatch(script, /\$\{\{/, 'no ${{ }} in the run: script');
  // Quoted source and destination; the destination is not inside release-assets/,
  // so SHA256SUMS.txt (written earlier over release-assets/*) never lists it.
  assert.match(script, new RegExp(`cp -- "\\$${envName}" "${escapeRegExp(BUNDLE)}"`));
  assert.doesNotMatch(script, /release-assets\//);
});

test('the one gh release create attaches the bundle, right after SHA256SUMS.txt', () => {
  assert.ok(create, 'expected a gh release create step');
  assert.equal((release.match(/gh release create/g) ?? []).length, 1, 'exactly one gh release create');
  assert.doesNotMatch(standaloneReleaseYml, /gh release upload/, 'immutable releases take no later upload');
  assert.match(
    create.text,
    new RegExp(`release-assets/SHA256SUMS\\.txt \\\\\\n\\s*"${escapeRegExp(BUNDLE)}" \\\\\\n`)
  );
  assert.ok(!create.text.includes(`release-assets/${BUNDLE}`), 'the bundle is not a staged asset');
  assert.match(create.text, PUBLISH_ONLY);
});

test('the release notes name the bundle and say what it is for', () => {
  const notes = create.text.match(/--notes "([^\n]*)"/)?.[1] ?? '';
  assert.match(notes, /ESCAPESUITE-v\$\{VERSION\}\.intoto\.jsonl/);
  assert.match(notes, /--bundle/);
  // SHA256SUMS.txt no longer covers literally every file on the release.
  assert.doesNotMatch(notes, /SHA-256 of every file here/);
});

test('verify-release requires the bundle', () => {
  const verify = job(standaloneReleaseYml, 'verify-release');
  assert.match(verify, /bash scripts\/verify-release-assets\.sh --require-bundle "v\$\{VERSION\}"/);
});

test('docs/VERIFY.md tells users how to check a file against the bundle, and what it is not', () => {
  const doc = read('docs/VERIFY.md');
  assert.match(doc, /ESCAPESUITE-v<version>\.intoto\.jsonl/);
  assert.match(
    doc,
    /gh attestation verify ESCAPEARTIST-[^\s]*\.html -R Bonham-Technologies\/ESCAPESUITE[^\n]*\n?[^\n]*--bundle ESCAPESUITE-v<version>\.intoto\.jsonl/
  );
  assert.match(doc, /every file except the `\.intoto\.jsonl` bundle/);
  assert.match(doc, /slsa-verifier/);
  assert.match(doc, /--custom-trusted-root/);
});

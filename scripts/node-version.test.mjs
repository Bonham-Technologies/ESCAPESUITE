/**
 * One Node.js line for the whole repository (ESCSUITE-590): CI's setup-node,
 * both `engines.node` fields and the docs that tell people which Node to
 * install all name Node 24, so nothing still points at Node 22 when it reaches
 * end of life (2027-04-30).
 *
 * The headless-artist Docker image is not checked here: its base is the
 * Playwright image, pinned to the Playwright version (readme-versions.test.ts),
 * and that image brings its own, newer Node.
 *
 * Run with: node --test scripts/node-version.test.mjs
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const NODE_MAJOR = '24';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const WORKFLOW_DIR = '.github/workflows';
const workflows = readdirSync(join(repoRoot, WORKFLOW_DIR))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: read(`${WORKFLOW_DIR}/${name}`) }));

test('every setup-node in every workflow runs Node 24', () => {
  let checked = 0;
  for (const { name, text } of workflows) {
    const envVersion = text.match(/^\s*NODE_VERSION:\s*['"]?([^'"\s#]+)/m)?.[1];
    for (const [, value] of text.matchAll(/^\s*node-version:\s*(.+?)\s*(?:#.*)?$/gm)) {
      const version = value === '${{ env.NODE_VERSION }}' ? envVersion : value.replace(/['"]/g, '');
      assert.equal(version, NODE_MAJOR, `${name}: node-version ${value} is not Node ${NODE_MAJOR}`);
      checked += 1;
    }
  }
  assert.ok(checked > 0, 'found no setup-node steps to check');
});

test('engines.node asks for Node 24 or newer, in the root and the headless kit', () => {
  for (const path of ['package.json', 'services/headless-artist/package.json']) {
    const { engines } = JSON.parse(read(path));
    assert.equal(engines?.node, `>=${NODE_MAJOR}`, `${path}: engines.node`);
  }
});

test('the docs that say which Node to install name Node 24', () => {
  const requirementLines = [
    ['services/headless-artist/README.md', /On a bare host with Node (\d+)/],
    ['services/headless-artist/README.md', /\*\*Node (\d+)[.\d]* or newer\*\* is required/],
    ['ESCAPE-SUITE-DOCUMENTATION.md', /^- Node\.js (\d+)/m],
    ['apps/artist/README.md', /^- Node\.js (\d+)/m],
    ['docs/ENVIRONMENT_SETUP.md', /^- \[Node\.js\]\(https:\/\/nodejs\.org\/\) (\d+)/m],
  ];
  for (const [path, pattern] of requirementLines) {
    const major = read(path).match(pattern)?.[1];
    assert.equal(major, NODE_MAJOR, `${path}: ${pattern} names Node ${major ?? '(missing)'}`);
  }
});

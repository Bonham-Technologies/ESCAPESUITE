/**
 * Guards docs/THREAT-MODEL.md (ESCSUITE-513), the one page that maps each
 * "nothing leaves your machine" claim to the control that enforces it and the
 * test or workflow that holds it.
 *
 * A threat model that cites a file which no longer exists is worse than none:
 * the reader can no longer check the claim. So every repository path the page
 * cites, as a `code` span or a relative Markdown link, must exist. The page
 * must also keep the sections the ticket asked for, and the README, SECURITY.md
 * and the hub's Known limitations page must keep linking to it.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, normalize, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const PAGE = 'docs/THREAT-MODEL.md';
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

/**
 * A `code` span that names a repository file or directory: path segments of
 * plain characters, at least one `/` or a known file extension, no spaces,
 * placeholders (`<version>`) or URL schemes. Anything else in backticks
 * (`'self'`, `file://`, `/_vercel/insights/`, a command) is not a path.
 */
const PATH_SPAN = /^\.?[A-Za-z0-9_@-][A-Za-z0-9_.@-]*(?:\/[A-Za-z0-9_.@-]+)*\/?$/;
const FILE_EXTENSION = /\.(?:md|mjs|js|ts|tsx|json|ya?ml|sh)$/;

/** Every repository path `markdown` cites, relative to the repo root. */
export function citedPaths(markdown, pagePath = PAGE) {
  const paths = new Set();
  for (const [, span] of markdown.matchAll(/`([^`\n]+)`/g)) {
    if (!PATH_SPAN.test(span)) continue;
    if (!span.includes('/') && !FILE_EXTENSION.test(span)) continue;
    paths.add(span.replace(/\/$/, ''));
  }
  // Relative Markdown links, resolved from the page's own directory.
  for (const [, target] of markdown.matchAll(/\]\(([^)\s]+)\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) continue;
    const file = target.split('#')[0];
    if (file === '') continue;
    paths.add(relative(repoRoot, normalize(join(repoRoot, dirname(pagePath), file))).split('\\').join('/'));
  }
  return [...paths].sort();
}

test('citedPaths finds code-span paths and relative links, and skips everything else', () => {
  const sample = [
    'See `scripts/offline-csp.mjs`, `vercel.json`, `.github/workflows/ci.yml` and `apps/e2e/tests/standalone/`.',
    "Not paths: `'self'`, `file://`, `/_vercel/insights/`, `pnpm build:deploy`, `ESCAPEARTIST-<version>.html`, `SHA256SUMS.txt`.",
    'Links: [verify](VERIFY.md#2-check-the-checksum), [readme](../README.md), [site](https://escapesuite.tech/limitations), [here](#accepted-risks).',
  ].join('\n');
  assert.deepEqual(citedPaths(sample, 'docs/X.md'), [
    '.github/workflows/ci.yml',
    'README.md',
    'apps/e2e/tests/standalone',
    'docs/VERIFY.md',
    'scripts/offline-csp.mjs',
    'vercel.json',
  ]);
});

test('every repository path the threat model cites exists', () => {
  assert.ok(existsSync(join(repoRoot, PAGE)), `${PAGE} is missing`);
  const paths = citedPaths(read(PAGE));
  // A page that cited nothing would pass vacuously; it maps claims to files.
  assert.ok(paths.length >= 20, `expected the threat model to cite at least 20 repository paths, found ${paths.length}`);
  const missing = paths.filter((path) => !existsSync(join(repoRoot, path)));
  assert.deepEqual(missing, [], `${PAGE} cites paths that do not exist:\n${missing.join('\n')}`);
});

test('the threat model names assets, trust boundaries, claims and accepted risks', () => {
  const page = read(PAGE);
  for (const heading of ['## What we protect', '## Trust boundaries', '## Claims, controls and the checks that hold them', '## Accepted risks']) {
    assert.ok(page.includes(`\n${heading}\n`), `missing section "${heading}"`);
  }
  const boundaries = page.slice(page.indexOf('## Trust boundaries'), page.indexOf('## Claims'));
  for (const boundary of [/browser/i, /extension/i, /hosting\s+provider/i, /release\s+pipeline/i, /`file:\/\/`\s+origin/]) {
    assert.match(boundaries, boundary);
  }
  const risks = page.slice(page.indexOf('## Accepted risks'));
  assert.match(risks, /malicious\s+(browser\s+)?extension/i);
  assert.match(risks, /compromised\s+(device|computer)/i);
  assert.match(risks, /hosted\s+site\s+serv(es|ing)\s+different\s+code/i);
  assert.match(risks, /SHA256SUMS\.txt/);
  assert.match(risks, /language[\s-]+pack/i);
});

test('the threat model scopes the shared file:// origin to Chromium, as the tests do', () => {
  const page = read(PAGE);
  assert.match(page, /Chromium/);
  assert.match(page, /Firefox\s+and\s+Safari\s+are\s+not\s+tested/);
  assert.doesNotMatch(page, /Chromium\s+and\s+Firefox\s+give\s+every\s+local\s+HTML\s+file/);
});

test('README, SECURITY.md and the Known limitations page link to the threat model', () => {
  assert.match(read('README.md'), /\]\(docs\/THREAT-MODEL\.md\)/);
  assert.match(read('SECURITY.md'), /\]\(docs\/THREAT-MODEL\.md\)/);
  assert.match(read('apps/plan/src/pages/Limitations/limitationsData.ts'), /docs\/THREAT-MODEL\.md/);
});

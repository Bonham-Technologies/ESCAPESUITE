/**
 * ESCSUITE-588: the user docs (`docs/user/*.md`) as one offline HTML file on
 * the umbrella release, beside the ESCAPECRAFT and ESCAPEARTIST files.
 *
 * - The real CLI (`apps/plan/offline-docs.ts`) builds the file from the
 *   repo's docs; the file loads nothing (no script, no stylesheet, image,
 *   frame or font file, no CSS url()), carries an offline policy that admits
 *   no network, has every user doc, and every anchor in it lands. Two builds
 *   in another time zone and locale give the same bytes.
 * - The wiring: `pnpm build:standalone` builds it, CI uploads it with the
 *   other offline files, standalone-release.yml publishes it under its
 *   versioned name and a -latest alias, verify-release-assets.sh checks its
 *   checksum and provenance but asks no SBOM of it (it ships no code), and
 *   compare-builds.mjs rebuilds it with the others.
 *
 * Node's built-in runner:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, describe, test } from 'node:test';

import { findCspMetas, findScripts, networkSources } from './offline-csp.mjs';
import { BUILDS, compareWithSums, umbrellaVersion } from './compare-builds.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');
const cli = join(repoRoot, 'apps/plan/offline-docs.ts');

/** The text of one top-level job, from its key to the next job's key. */
function job(text, name) {
  const start = text.match(new RegExp(`^  ${name}:\\s*$`, 'm'));
  assert.ok(start, `expected a job named ${name}`);
  const rest = text.slice(start.index + start[0].length);
  const end = rest.match(/^ {2}\S.*:\s*$/m);
  return end ? rest.slice(0, end.index) : rest;
}

/** The step of a job whose text matches `pattern`. */
function step(jobText, pattern) {
  const found = jobText.split(/^(?= {6}- )/m).slice(1).find((s) => pattern.test(s));
  assert.ok(found, `expected a step matching ${pattern}`);
  return found;
}

/** The CLI's output for `out`, built in another time zone and locale, as reproducible-build.yml's second copy is. */
function buildDocs(out, tz) {
  execFileSync(process.execPath, [cli, '--out', out], {
    cwd: repoRoot,
    env: { ...process.env, TZ: tz, LANG: 'C', LC_ALL: 'C' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return readFileSync(out);
}

describe('the offline docs file, built from docs/user/', () => {
  let work;
  let html;
  let bytes;

  before(() => {
    work = mkdtempSync(join(tmpdir(), 'offline-docs-'));
    bytes = buildDocs(join(work, 'a', 'docs.html'), 'UTC');
    html = bytes.toString('utf8');
  });

  after(() => rmSync(work, { recursive: true, force: true }));

  test('is built, and rebuilds byte for byte in another time zone and locale', () => {
    assert.ok(bytes.length > 0);
    assert.ok(buildDocs(join(work, 'b', 'elsewhere', 'docs.html'), 'Pacific/Kiritimati').equals(bytes));
  });

  test('carries no script at all', () => {
    assert.deepEqual(findScripts(html), []);
  });

  test('has exactly one Content-Security-Policy, and it admits no network', () => {
    const metas = findCspMetas(html);
    assert.equal(metas.length, 1);
    assert.deepEqual(networkSources(metas[0].policy), []);
    assert.match(metas[0].policy, /script-src 'none'/);
    assert.ok(html.indexOf(metas[0].tag) < html.indexOf('<style>'), 'the policy comes before the styles');
  });

  test('loads nothing: no element that fetches a file, and no src or srcset attribute', () => {
    const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
    for (const tag of tags) {
      assert.doesNotMatch(tag, /^<(script|link|img|iframe|frame|object|embed|source|video|audio|track|image|use|base|form|input)\b/i, tag);
      assert.doesNotMatch(tag, /\s(src|srcset|poster|background|data|action)\s*=/i, tag);
    }
  });

  test('its styles are inline and fetch nothing: no url() and no @import', () => {
    const styles = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    assert.equal(styles.length, 1);
    for (const css of styles) assert.doesNotMatch(css, /url\s*\(|@import/i);
  });

  test('names the network only in links a reader clicks', () => {
    const tags = html.match(/<[a-z][^>]*>/gi) ?? [];
    for (const tag of tags.filter((t) => /(?:https?|wss?):/i.test(t))) {
      assert.match(tag, /^<a href="(?:https?:\/\/|mailto:)[^"]*"(?: title="[^"]*")?>$/, tag);
    }
  });

  test('has every user doc as a section headed by its title', () => {
    const files = readdirSync(join(repoRoot, 'docs/user')).filter((name) => name.endsWith('.md'));
    assert.ok(files.length > 1);
    const sections = [...html.matchAll(/<h1 id="page-([^"]+)">/g)].map((m) => m[1]);
    assert.deepEqual(
      [...sections].sort(),
      files.map((name) => (name === 'README.md' ? 'index' : name.slice(0, -3))).sort()
    );
    assert.equal(sections[0], 'index', 'the index comes first');
  });

  test('lands every anchor link on an element of the file, and no id is used twice', () => {
    const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length);
    const targets = [...html.matchAll(/href="#([^"]*)"/g)].map((m) => decodeURIComponent(m[1]));
    assert.ok(targets.length > 10);
    for (const target of targets) assert.ok(ids.includes(target), `#${target} lands nowhere`);
  });
});

test('no user doc links the -latest download of the docs file: offline.md names the Releases page', () => {
  for (const name of readdirSync(join(repoRoot, 'docs/user'))) {
    assert.doesNotMatch(read(`docs/user/${name}`), /releases\/latest\/download\/ESCAPESUITE-docs/, name);
  }
  const offline = read('docs/user/offline.md');
  assert.ok(offline.includes('ESCAPESUITE-docs-<version>.html'));
});

test('pnpm build:standalone builds the docs file, and CI uploads it with the other offline files', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['build:standalone'], /pnpm --filter=@escapesuite\/plan run build:offline-docs$/);
  const plan = JSON.parse(read('apps/plan/package.json'));
  assert.equal(plan.scripts['build:offline-docs'], 'node offline-docs.ts');
  assert.ok(JSON.parse(read('apps/plan/tsconfig.node.json').replace(/\/\*[\s\S]*?\*\//g, '')).include.includes('offline-docs.ts'));

  const upload = step(job(read('.github/workflows/ci.yml'), 'standalone'), /name: standalone-builds/);
  assert.match(upload, /^\s+apps\/plan\/dist-docs\s*$/m);
  assert.match(read('.gitignore'), /^apps\/plan\/dist-docs\/$/m);
});

test('standalone-release.yml publishes the docs file under its versioned name and a -latest alias', () => {
  const yml = read('.github/workflows/standalone-release.yml');
  const prepare = step(job(yml, 'prepare'), /prepare release artifacts/);
  assert.match(prepare, /DOCS_HTML=\$\(find \.\/artifacts -name "docs\.html" -path "\*\/plan\/dist-docs\/\*" \| head -1\)/);
  assert.ok(prepare.includes('cp "$DOCS_HTML" "dist/docs/ESCAPESUITE-docs-${VERSION}.html"'));
  assert.ok(prepare.includes('cp "$DOCS_HTML" "dist/docs/ESCAPESUITE-docs-latest.html"'));

  const release = job(yml, 'release');
  const stage = step(release, /- name: Stage release assets/);
  const create = step(release, /- name: Create release/);
  for (const [text, prefix] of [
    [stage, 'dist/docs/'],
    [create, 'release-assets/'],
  ]) {
    for (const name of ['ESCAPESUITE-docs-${VERSION}.html', 'ESCAPESUITE-docs-latest.html']) {
      const at = text.indexOf(`"${prefix}${name}"`);
      assert.notEqual(at, -1, `expected ${prefix}${name}`);
      assert.ok(at > text.indexOf('ESCAPEARTIST-latest.html'), `${name} comes after the ESCAPEARTIST alias`);
      assert.ok(at < text.lastIndexOf('SHA256SUMS'), `${name} comes before SHA256SUMS.txt`);
    }
  }
  // Every version reaches the scripts through env:, never inline.
  for (const text of [prepare, stage, create]) {
    const run = text.slice(text.indexOf('run: |'));
    assert.doesNotMatch(run, /\$\{\{/);
  }

  // The help sheets name the same file.
  assert.ok(read('packages/shared/src/config/index.ts').includes("'ESCAPESUITE-docs-<version>.html'"));
});

test("the umbrella version is the workflow's: the higher app version, prerelease ignored, a tie to ESCAPECRAFT", () => {
  const yml = read('.github/workflows/standalone-release.yml');
  const snippet = /BASE_VERSION=\$\(node -p "([\s\S]*?)"\)/.exec(yml);
  assert.ok(snippet, 'expected the version step to compute BASE_VERSION with node -p');
  const work = mkdtempSync(join(tmpdir(), 'umbrella-version-'));
  try {
    for (const [craft, artist] of [
      ['2.22.0', '2.21.9'],
      ['2.21.9', '2.22.0'],
      ['3.0.0', '2.99.99'],
      ['2.22.0-rc.1', '2.22.0'],
      ['2.22.0', '2.22.0-rc.1'],
      ['10.0.0', '9.0.0'],
      ['1.2.3', '1.2.3'],
    ]) {
      for (const [app, version] of [
        ['craft', craft],
        ['artist', artist],
      ]) {
        mkdirSync(join(work, 'apps', app), { recursive: true });
        writeFileSync(join(work, 'apps', app, 'package.json'), JSON.stringify({ version }));
      }
      const workflow = execFileSync(process.execPath, ['-p', snippet[1]], { cwd: work, encoding: 'utf8' }).trim();
      assert.equal(umbrellaVersion(work), workflow, `craft ${craft}, artist ${artist}`);
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

test('compare-builds.mjs rebuilds the docs file with the offline apps, under the umbrella version', () => {
  const docs = BUILDS.find((build) => build.name === 'ESCAPESUITE-docs');
  assert.ok(docs, 'expected the docs file among the compared builds');
  assert.equal(docs.output, 'apps/plan/dist-docs/docs.html');

  const work = mkdtempSync(join(tmpdir(), 'compare-docs-'));
  try {
    const sha = (text) => createHash('sha256').update(text).digest('hex');
    const files = { craft: '<html>c</html>', artist: '<html>a</html>' };
    for (const [app, version] of [
      ['craft', '2.21.0'],
      ['artist', '2.22.1'],
    ]) {
      mkdirSync(join(work, 'apps', app, 'dist'), { recursive: true });
      writeFileSync(join(work, 'apps', app, 'package.json'), JSON.stringify({ version }));
      writeFileSync(join(work, 'apps', app, 'dist', 'index.html'), files[app]);
    }
    mkdirSync(join(work, 'apps', 'plan', 'dist-docs'), { recursive: true });
    writeFileSync(join(work, docs.output), '<html>docs</html>');
    const sums = [
      `${sha(files.craft)}  ESCAPECRAFT-2.21.0.html`,
      `${sha(files.artist)}  ESCAPEARTIST-2.22.1.html`,
      `${sha('<html>docs</html>')}  ESCAPESUITE-docs-2.22.1.html`,
      `${sha('<html>docs</html>')}  ESCAPESUITE-docs-latest.html`,
    ].join('\n');
    const result = compareWithSums(work, sums);
    assert.equal(result.ok, true, result.lines.join('\n'));
    assert.ok(result.lines.includes(`ESCAPESUITE-docs-2.22.1.html: match, sha256 ${sha('<html>docs</html>')}`));
    assert.ok(result.lines.includes(`ESCAPESUITE-docs-latest.html: match, sha256 ${sha('<html>docs</html>')}`));

    const stale = compareWithSums(work, sums.replace(/^\S+(?=  ESCAPESUITE-docs-2)/m, '0'.repeat(64)));
    assert.equal(stale.ok, false);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
});

describe('verify-release-assets.sh and the docs file', () => {
  // A fake `gh`, as in verify-release-assets.test.mjs: it serves FAKE_RELEASE_DIR as
  // the release and fails an attestation check for a name in FAKE_UNATTESTED, or,
  // for an SBOM check, in FAKE_NO_SBOM.
  const FAKE_GH = `#!/usr/bin/env bash
set -euo pipefail
echo "$*" >> "$FAKE_GH_LOG"
case "$1 $2" in
  "release download")
    dir=""
    while [ $# -gt 0 ]; do
      if [ "$1" = "--dir" ]; then dir=$2; shift; fi
      shift
    done
    cp "$FAKE_RELEASE_DIR"/* "$dir"/
    ;;
  "attestation verify")
    name=$(basename "$3")
    bad_list="\${FAKE_UNATTESTED:-}"
    case " $* " in
      *" --predicate-type "*) bad_list="\${FAKE_NO_SBOM:-}" ;;
    esac
    for bad in $bad_list; do
      if [ "$bad" = "$name" ]; then exit 1; fi
    done
    ;;
  *) exit 64 ;;
esac
`;
  const ASSETS = {
    'ESCAPECRAFT-9.9.9.html': '<html>craft</html>',
    'ESCAPECRAFT-latest.html': '<html>craft</html>',
    'ESCAPEARTIST-9.9.9.html': '<html>artist</html>',
    'ESCAPEARTIST-latest.html': '<html>artist</html>',
    'ESCAPESUITE-docs-9.9.9.html': '<html>docs</html>',
    'ESCAPESUITE-docs-latest.html': '<html>docs</html>',
    'escapesuite-headless-artist-9.9.9.tgz': 'kit bytes',
    'ESCAPECRAFT-9.9.9.spdx.json': '{}',
    'ESCAPEARTIST-9.9.9.spdx.json': '{}',
    'escapesuite-headless-artist-9.9.9.spdx.json': '{}',
  };

  function verify(env = {}) {
    const work = mkdtempSync(join(tmpdir(), 'verify-docs-'));
    try {
      const release = join(work, 'release');
      mkdirSync(release);
      mkdirSync(join(work, 'bin'));
      writeFileSync(join(work, 'bin', 'gh'), FAKE_GH);
      chmodSync(join(work, 'bin', 'gh'), 0o755);
      let sums = '';
      for (const [name, content] of Object.entries(ASSETS)) {
        writeFileSync(join(release, name), content);
        sums += `${createHash('sha256').update(content).digest('hex')}  ${name}\n`;
      }
      writeFileSync(join(release, 'SHA256SUMS.txt'), sums);
      const result = spawnSync('bash', [join(here, 'verify-release-assets.sh'), 'v9.9.9', 'o/r'], {
        encoding: 'utf8',
        env: {
          ...process.env,
          PATH: `${join(work, 'bin')}:${process.env.PATH}`,
          FAKE_GH_LOG: join(work, 'gh.log'),
          FAKE_RELEASE_DIR: release,
          VERIFY_RETRY_SECONDS: '0',
          ...env,
        },
      });
      const log = existsSync(join(work, 'gh.log')) ? readFileSync(join(work, 'gh.log'), 'utf8') : '';
      return { ...result, output: result.stdout + result.stderr, log };
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  }

  test('passes a release whose docs file has a checksum and provenance but no SBOM', () => {
    const result = verify();
    assert.equal(result.status, 0, result.output);
    const sbomChecks = result.log.split('\n').filter((line) => line.includes('--predicate-type'));
    assert.ok(sbomChecks.length > 0);
    assert.ok(!sbomChecks.some((line) => line.includes('ESCAPESUITE-docs')), 'no SBOM is asked of the docs file');
    assert.match(result.log, /^attestation verify \S*\/ESCAPESUITE-docs-9\.9\.9\.html --repo o\/r$/m);
  });

  test('still fails a docs file with no provenance attestation', () => {
    const result = verify({ FAKE_UNATTESTED: 'ESCAPESUITE-docs-latest.html' });
    assert.notEqual(result.status, 0);
    assert.match(result.output, /ESCAPESUITE-docs-latest\.html/);
  });
});

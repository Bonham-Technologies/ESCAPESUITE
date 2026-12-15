/**
 * Keeps `docs/HOW-IT-IS-BUILT.md` true (ESCSUITE-610): every figure on it
 * comes from `scripts/how-it-is-built.mjs`, which reads git history, and the
 * rest of the page carries its required sections and links and nothing
 * private. Here the generator runs on a small git repository built in a temp
 * directory, so its counting is checked everywhere, CI included; the real
 * page's block is rebuilt from the commit it names whenever this clone has
 * the full history (CI's checkout is shallow, so there that one check skips
 * and says why).
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { after, before, describe, test } from 'node:test';
import {
  FIGURES_END,
  FIGURES_START,
  PAGE_PATH,
  REQUIRED_HEADINGS,
  chooseStamp,
  collectFigures,
  figuresBlock,
  isAncestor,
  isShallow,
  pageProblems,
  parseFigures,
  renderFigures,
  replaceBlock,
  resolveCommit,
  revertRate,
} from './how-it-is-built.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const page = readFileSync(join(root, PAGE_PATH), 'utf8');
const readme = readFileSync(join(root, 'README.md'), 'utf8');

// ---------------------------------------------------------------- fixture

const IDENTITY = {
  GIT_AUTHOR_NAME: 'Fixture Author',
  GIT_AUTHOR_EMAIL: 'author@example.invalid',
  GIT_COMMITTER_NAME: 'Fixture Committer',
  GIT_COMMITTER_EMAIL: 'committer@example.invalid',
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
};

function run(cwd, args, env = {}) {
  return execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, ...IDENTITY, ...env },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/** A commit at `date` (ISO with offset), optionally by another author, writing `files`. */
function commit(dir, message, date, { files = {}, author } = {}) {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  run(dir, ['add', '-A']);
  const env = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date };
  if (author) env.GIT_AUTHOR_NAME = author;
  run(dir, ['commit', '--allow-empty', '-q', '-m', message], env);
  return run(dir, ['rev-parse', 'HEAD']).trim();
}

let fixture;
let repo;
let stamp;
let branchTip;

before(() => {
  fixture = mkdtempSync(join(tmpdir(), 'how-it-is-built-'));
  repo = join(fixture, 'repo');
  mkdirSync(repo);
  run(repo, ['init', '-q', '-b', 'main']);
  // 23:30 at UTC-5 is the next day in UTC: the dates must come out in UTC.
  commit(repo, 'initial import', '2026-01-02T23:30:00-05:00', {
    files: {
      'packages/demo/package.json': JSON.stringify({ scripts: { 'test:coverage': 'vitest run --coverage' } }),
      'packages/demo/vitest.config.ts':
        'export default { test: { coverage: { thresholds: { lines: 99.5, statements: 99, branches: 93, functions: 100 } } } };\n',
      'packages/demo/src/x.test.ts': '',
      'packages/nocov/package.json': JSON.stringify({ scripts: { test: 'vitest' } }),
      'apps/e2e/tests/a.spec.ts': '',
      'apps/e2e/scripts/w.test.mjs': '',
      'scripts/y.test.mjs': '',
      'scripts/y.mjs': '',
    },
  });
  commit(repo, 'feat: one (#1)\n\nBody.\n\nCo-authored-by: Claude Example <noreply@example.invalid>', '2026-01-04T10:00:00Z', {
    files: { 'apps/plan/src/z.test.tsx': '' },
  });
  run(repo, ['checkout', '-q', '-b', 'dep']);
  commit(repo, 'Bump foo from 1.0.0 to 1.0.1\n\nCo-authored-by: Claude Example <noreply@example.invalid>', '2026-01-05T10:00:00Z', {
    files: { 'dep.txt': 'x' },
    author: 'dependabot[bot]',
  });
  run(repo, ['checkout', '-q', 'main']);
  run(repo, ['merge', '-q', '--no-ff', 'dep', '-m', 'Merge pull request #2 from someone/dependabot/npm_and_yarn/foo-1.0.1'], {
    GIT_AUTHOR_DATE: '2026-01-05T11:00:00Z',
    GIT_COMMITTER_DATE: '2026-01-05T11:00:00Z',
  });
  commit(repo, 'chore(deps): bump bar from 2.0.0 to 2.1.0 (#3)', '2026-01-06T10:00:00Z', { author: 'dependabot[bot]' });
  commit(repo, 'chore: version packages (#4)', '2026-01-07T10:00:00Z', { author: 'github-actions[bot]' });
  commit(repo, 'Revert "feat: one (#1)" (#5)', '2026-01-08T10:00:00Z');
  commit(repo, 'revert: the blocked-storage notice for turning the nightly red (#6)', '2026-01-09T10:00:00Z');
  commit(repo, 'a direct commit, no pull request', '2026-01-10T10:00:00Z');
  stamp = commit(repo, 'docs: tidy (#7)', '2026-01-11T20:00:00-08:00', { files: { 'apps/e2e/tests/b.spec.ts': '' } });
  run(repo, ['update-ref', 'refs/remotes/origin/main', stamp]);
  run(repo, ['checkout', '-q', '-b', 'feature']);
  branchTip = commit(repo, 'wip on a branch', '2026-01-12T10:00:00Z');
});

after(() => rmSync(fixture, { recursive: true, force: true }));

// ---------------------------------------------------------------- generator

describe('collectFigures on a fixture repository', () => {
  test('counts pull requests, bots, trailers, reverts, test files and floors along main', () => {
    assert.deepEqual(collectFigures(repo, stamp), {
      sha: stamp,
      date: '2026-01-12',
      since: '2026-01-03',
      prs: 7,
      releasePrs: 1,
      dependabotPrs: 2,
      claudePrs: 1,
      reverts: 2,
      testFiles: 6,
      unitTestFiles: 2,
      e2eTestFiles: 2,
      scriptTestFiles: 2,
      lineFloor: 99.5,
      branchFloor: 93,
    });
  });

  test('reads the tree at the commit it is given, not the working tree', () => {
    const before = collectFigures(repo, `${stamp}~1`);
    assert.equal(before.testFiles, 5);
    assert.equal(before.prs, 6);
  });

  test('a branch commit counts its branch, but --write refuses to stamp it', () => {
    assert.equal(collectFigures(repo, branchTip).prs, 7);
    assert.equal(chooseStamp(repo), stamp, 'default stamp is the merge-base with origin/main');
    assert.equal(chooseStamp(repo, stamp), stamp);
    assert.throws(() => chooseStamp(repo, branchTip), /is not on origin\/main/);
    assert.throws(() => chooseStamp(repo, 'no-such-rev'), /is not a commit/);
  });

  test('a shallow clone is refused, so partial history never gives a count', () => {
    const shallow = join(fixture, 'shallow');
    execFileSync('git', ['clone', '-q', '--depth', '1', '--branch', 'main', pathToFileURL(repo).href, shallow], {
      env: { ...process.env, ...IDENTITY },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    assert.equal(isShallow(shallow), true);
    assert.throws(() => collectFigures(shallow, 'HEAD'), /shallow/);
  });

  test('a package with test:coverage but no thresholds is an error, not a silent skip', () => {
    const broken = join(fixture, 'broken');
    mkdirSync(broken);
    run(broken, ['init', '-q', '-b', 'main']);
    const sha = commit(broken, 'x (#1)', '2026-01-01T00:00:00Z', {
      files: { 'apps/a/package.json': JSON.stringify({ scripts: { 'test:coverage': 'x' } }), 'apps/a/vitest.config.ts': '{}' },
    });
    assert.throws(() => collectFigures(broken, sha), /no coverage.thresholds/);
  });

  test('render then parse gives the same figures back', () => {
    const figures = collectFigures(repo, stamp);
    const block = renderFigures(figures);
    assert.ok(block.startsWith(FIGURES_START) && block.endsWith(FIGURES_END));
    assert.deepEqual(parseFigures(block), { ...figures });
    assert.equal(renderFigures(parseFigures(block)), block);
  });

  test('a block edited by hand no longer matches the history it names', () => {
    const block = renderFigures(collectFigures(repo, stamp));
    const edited = block.replace('| Pull requests merged into `main` | 7 |', '| Pull requests merged into `main` | 8 |');
    assert.notEqual(edited, block);
    assert.notEqual(renderFigures(collectFigures(repo, parseFigures(edited).sha)), edited);
  });

  test('revertRate is per hundred pull requests, one decimal place', () => {
    assert.equal(revertRate(4, 1127), '0.4');
    assert.equal(revertRate(2, 7), '28.6');
    assert.equal(revertRate(0, 0), '0.0');
  });
});

// ---------------------------------------------------------------- the real page

const block = figuresBlock(page);

test('the page passes every check that needs no history', () => {
  assert.deepEqual(pageProblems(page, root, readme), []);
});

test('the page stamps a full commit sha, and its block round-trips through the renderer', () => {
  assert.ok(block, 'the page has one generated block');
  const figures = parseFigures(block);
  assert.ok(figures, 'the block parses');
  assert.match(figures.sha, /^[0-9a-f]{40}$/);
  assert.match(figures.date, /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(renderFigures(figures), block);
});

test('the block matches the history at the commit it names', (t) => {
  if (isShallow(root)) {
    const reason = 'this clone is shallow (CI checks out one commit), so the counts are not rebuilt here; run pnpm test:scripts in a full clone';
    console.log(`# how-it-is-built: skipped the rebuild: ${reason}`);
    t.skip(reason);
    return;
  }
  const { sha } = parseFigures(block);
  // A full clone must hold the stamp: a missing one was stamped off main and would never be checked again.
  assert.ok(resolveCommit(root, sha), `stamp ${sha} is not in this full clone; stamp a commit on main with --write`);
  assert.ok(isAncestor(root, sha, 'HEAD'), `stamp ${sha} is not an ancestor of HEAD`);
  assert.equal(renderFigures(collectFigures(root, sha)), block);
  console.log(`# how-it-is-built: rebuilt the figures at ${sha} and they match`);
});

// ---------------------------------------------------------------- broken copies

/** The page with `text` added as a paragraph before the first required heading. */
const withLine = (text) => page.replace(`${REQUIRED_HEADINGS[0]}\n`, `${text}\n\n${REQUIRED_HEADINGS[0]}\n`);

test('a number typed outside the generated block fails', () => {
  assert.deepEqual(pageProblems(withLine('Over a thousand pull requests, 1000 of them.'), root, readme), [
    'the number "1000" is typed by hand outside the generated block',
  ]);
});

test('a block whose figures disagree with each other fails', () => {
  const broken = page.replace(/\(\d+\.\d per hundred pull requests\)/, '(99.9 per hundred pull requests)');
  assert.notEqual(broken, page);
  assert.deepEqual(pageProblems(broken, root, readme), [
    'the generated block is not exactly what the script renders; rebuild it with --write',
  ]);
});

test('a page without the block fails', () => {
  const broken = page.replace(FIGURES_START, '');
  assert.deepEqual(pageProblems(broken, root, readme), [
    `no single generated block between ${FIGURES_START} and ${FIGURES_END}`,
  ]);
  assert.throws(() => replaceBlock(broken, 'x'), /no single/);
});

for (const [text, what] of [
  ['See the board at tracker.atlassian.net for more.', 'an Atlassian reference'],
  ['Tracked in Jira.', 'a Jira reference'],
  ['Recorded in Confluence.', 'a Confluence reference'],
  ['Merged by mrbonha.', "the maintainer's login"],
  ['Written by Matt.', "the maintainer's name"],
  ['Policy lives in bonham-ops.', 'an internal repository name'],
  ['See the OPS space.', 'an internal space name'],
  ['Ask contact@example.org.', 'an email address'],
]) {
  test(`private context fails: ${what}`, () => {
    const problems = pageProblems(withLine(text), root, readme);
    assert.deepEqual(problems.map((p) => p.replace(/: ".*"$/, '')), [`the page carries ${what}`]);
  });
}

test('a ticket key fails, as a key and as a typed number', () => {
  for (const key of ['ESCSUITE-610', 'BTS-4', 'BORG-254']) {
    const problems = pageProblems(withLine(`Done in ${key}.`), root, readme);
    assert.ok(problems.includes(`the page carries a ticket key: "${key.replace(/\d+$/, (d) => d[0])}"`), problems.join('\n'));
  }
});

test('a link outside the project fails', () => {
  assert.deepEqual(pageProblems(withLine('[elsewhere](https://example.com/x)'), root, readme), [
    'link https://example.com/x points outside the project\'s own sites',
  ]);
  assert.deepEqual(pageProblems(withLine('[fork](https://github.com/someone/ESCAPESUITE)'), root, readme), [
    "link https://github.com/someone/ESCAPESUITE points outside the project's GitHub organisation",
  ]);
});

test('a broken relative link fails', () => {
  assert.deepEqual(pageProblems(withLine('[gone](reference/no-such-file.md)'), root, readme), [
    'link target reference/no-such-file.md does not exist',
  ]);
});

test('a missing required link fails', () => {
  const noGuide = page.replace('(https://bonham.tech/field-guides/)', '(https://bonham.tech/)');
  assert.deepEqual(pageProblems(noGuide, root, readme), ['the page does not link https://bonham.tech/field-guides/']);
  const noClaude = page.replace('(../.claude/)', '(../.github/)');
  assert.deepEqual(pageProblems(noClaude, root, readme), ['the page does not link .claude']);
});

test('a missing required heading fails', () => {
  const broken = page.replace("## What the gates don't catch\n", '## Limits\n');
  assert.deepEqual(pageProblems(broken, root, readme), ['no "## What the gates don\'t catch" heading']);
});

test('the README must link the page from its "How we know it works" section', () => {
  const broken = readme.replace('(docs/HOW-IT-IS-BUILT.md)', '(docs/VERIFY.md)');
  assert.notEqual(broken, readme);
  assert.deepEqual(pageProblems(page, root, broken), [
    `the README's "How we know it works" section does not link ${PAGE_PATH}`,
  ]);
});

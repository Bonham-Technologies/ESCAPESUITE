/**
 * Guards the open-source checklist items this public repository's workflows
 * and contributor files must keep passing (ESCSUITE-476):
 *
 * - GA-2: every workflow declares workflow-level permissions, read-only; a
 *   job that needs more widens its own block (release.yml's jobs since
 *   ESCSUITE-562, for Scorecard's Token-Permissions check).
 * - GA-4: every action from outside this repository is pinned: to a full
 *   commit SHA with its version in a trailing comment, or to a ref that
 *   .github/workflows/actions.lock locks for that workflow (BORG-198; the
 *   rule is scripts/actions-lock.mjs). Each action is pinned the same way
 *   in every workflow.
 * - GA-5: in ci.yml, a job that reads a secret on a pull request does so
 *   behind an Environment and never for a fork.
 * - GA-8: no run: script or github-script in any workflow expands event text
 *   or a step/job output inline; those reach the script through env instead,
 *   so their text is data, never code (every workflow since ESCSUITE-589).
 * - CF-5: CODEOWNERS covers /.claude/.
 * - CF-6: the PR template asks for a plain `Ticket: ESCSUITE-N`.
 * - ESCSUITE-514: scorecard.yml runs OpenSSF Scorecard weekly and on pushes to
 *   main and publishes the results, within the Scorecard API's workflow
 *   restrictions and with least privilege; `id-token: write` is granted only
 *   to the jobs listed in ID_TOKEN_JOBS.
 *
 * Run with: node --test scripts/oss-workflow-hardening.test.mjs
 */
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { isPinned, readActionsLock } from './actions-lock.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..');
const read = (path) => readFileSync(join(repoRoot, path), 'utf8');

const WORKFLOW_DIR = '.github/workflows';
const workflows = readdirSync(join(repoRoot, WORKFLOW_DIR))
  .filter((name) => /\.ya?ml$/.test(name))
  .map((name) => ({ name, text: read(`${WORKFLOW_DIR}/${name}`) }));
const ciYml = read(`${WORKFLOW_DIR}/ci.yml`);
const standaloneReleaseYml = read(`${WORKFLOW_DIR}/standalone-release.yml`);

/** The workflow-level `permissions:` block's lines, or null when there is none. */
function workflowPermissions(text) {
  const inline = text.match(/^permissions:[ \t]*(\{\}|read-all|write-all)[ \t]*$/m);
  if (inline) return [inline[1]];
  const block = text.match(/^permissions:[ \t]*\n((?:[ \t]+.*\n|[ \t]*\n)+)/m);
  if (!block) return null;
  return block[1]
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean);
}

/** A job's own `permissions:` lines, or null when it has none. */
function jobPermissions(jobText) {
  const inline = jobText.match(/^ {4}permissions:[ \t]*(\{\}|read-all|write-all)[ \t]*$/m);
  if (inline) return [inline[1]];
  const block = jobText.match(/^ {4}permissions:[ \t]*(?:#.*)?\n((?: {6,}.*\n|[ \t]*\n)+)/m);
  if (!block) return null;
  return block[1]
    .split('\n')
    .map((line) => line.replace(/#.*/, '').trim())
    .filter(Boolean);
}

/** Every top-level job of a workflow, as { name, text }. */
function jobs(text) {
  const body = text.slice(text.search(/^jobs:\s*$/m));
  const starts = [...body.matchAll(/^ {2}([A-Za-z0-9_-]+):\s*$/gm)];
  return starts.map((match, i) => ({
    name: match[1],
    text: body.slice(match.index, i + 1 < starts.length ? starts[i + 1].index : undefined),
  }));
}

/**
 * The text of every `key:` block scalar (or one-line value) in `text`, such as
 * each `run:` script. A block runs until the first non-blank line indented no
 * deeper than the key itself.
 */
function blocks(text, key) {
  const lines = text.split('\n');
  const found = [];
  for (let i = 0; i < lines.length; i++) {
    const match = lines[i].match(new RegExp(`^(\\s*(?:- )?)${key}:\\s*(.*)$`));
    if (!match) continue;
    const keyIndent = match[1].length;
    const value = match[2];
    if (!/^[|>][-+]?\s*$/.test(value)) {
      found.push(value);
      continue;
    }
    const body = [];
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.trim() !== '' && line.search(/\S/) <= keyIndent) break;
      body.push(line);
    }
    found.push(body.join('\n'));
  }
  return found;
}

test('every workflow declares read-only workflow-level permissions (GA-2, ESCSUITE-562)', () => {
  assert.ok(workflows.length > 0, 'no workflows found');
  for (const { name, text } of workflows) {
    const perms = workflowPermissions(text);
    assert.ok(perms, `${name} has no workflow-level permissions block`);
    assert.ok(
      perms.includes('contents: read') || perms.includes('{}'),
      `${name}: expected contents: read (or {}) at workflow level, got ${perms.join(', ')}`
    );
    for (const line of perms) {
      assert.doesNotMatch(line, /write/, `${name}: workflow-level permissions must not grant ${line}`);
    }
  }
});

test("release.yml's jobs each declare the writes they need (ESCSUITE-562)", () => {
  const releaseYml = workflows.find(({ name }) => name === 'release.yml');
  assert.ok(releaseYml, 'release.yml not found');
  const byName = new Map(jobs(releaseYml.text).map((job) => [job.name, jobPermissions(job.text)]));
  // The changesets step opens the "Version Packages" PR and pushes tags.
  assert.deepEqual(byName.get('release'), ['contents: write', 'pull-requests: write']);
  // Sets make_latest=false on the per-package releases the run published.
  assert.deepEqual(byName.get('mark-per-package-releases-not-latest'), ['contents: write']);
  for (const [job, perms] of byName) {
    assert.ok(perms, `release.yml job ${job} must declare its own permissions`);
  }
});

test('every external action is pinned to a commit SHA with its version, or locked in actions.lock (GA-4)', () => {
  const lock = readActionsLock(repoRoot);
  const shaByAction = new Map();
  for (const { name, text } of workflows) {
    for (const match of text.matchAll(/^\s*(?:- )?uses:\s*(\S+)(.*)$/gm)) {
      const [, ref, rest] = match;
      if (ref.startsWith('./') || ref.startsWith('docker://')) continue;
      const [action, version] = ref.split('@');
      assert.ok(
        isPinned(lock, name, ref),
        `${name}: ${ref} is neither pinned to a commit SHA nor locked in actions.lock`
      );
      const locked = !/^[0-9a-f]{40}$/.test(version);
      if (!locked) {
        assert.match(rest, /^\s+#\s*v\d+\.\d+\.\d+\s*$/, `${name}: ${ref} needs a "# vX.Y.Z" comment`);
      }
      const pin = locked ? `${version} (actions.lock)` : `${version}${rest.trim()}`;
      const seen = shaByAction.get(action);
      assert.ok(
        !seen || seen.pin === pin,
        `${action} is pinned as ${pin} in ${name} but as ${seen?.pin} in ${seen?.file}`
      );
      shaByAction.set(action, { pin, file: name });
    }
  }
  // The six actions the checklist names are all in use, so all are covered above.
  for (const action of [
    'actions/cache',
    'actions/checkout',
    'actions/download-artifact',
    'actions/github-script',
    'actions/setup-node',
    'actions/upload-artifact',
  ]) {
    assert.ok(shaByAction.has(action), `${action} is no longer used; update this list`);
  }
});

test('a ci.yml job that reads a secret on a pull request is behind an Environment and skips forks (GA-5)', () => {
  // ci.yml runs on pull_request, so every job is reachable from a PR
  // unless its own `if:` limits it to pushes.
  const withSecrets = jobs(ciYml).filter(({ text }) => /secrets\.(?!GITHUB_TOKEN\b)/.test(text));
  assert.ok(withSecrets.length > 0, 'expected the deploy job to read VERCEL_TOKEN');
  for (const { name, text } of withSecrets) {
    assert.match(text, /^ {4}environment:/m, `${name} reads a secret but has no environment`);
    // The job's own `if:` (indented four spaces), with its continuation lines.
    const condition = text.match(/^ {4}if:.*\n(?:(?: {6,}.*)?\n)*/m)?.[0] ?? '';
    assert.match(
      condition,
      /github\.event\.pull_request\.head\.repo\.full_name == github\.repository/,
      `${name} reads a secret but does not skip pull requests from forks`
    );
  }
});

test('no run: script or github-script expands event text or an output inline (GA-3, GA-8)', () => {
  // Event payload text (titles, branch names, package versions read from a PR's
  // checkout) and outputs derived from it reach scripts through env, never `${{ }}`.
  const UNSAFE = /\$\{\{[^}]*(github\.event\.|github\.head_ref|\.outputs\.|inputs\.)[^}]*\}\}/;
  // Every workflow, release.yml included (ESCSUITE-589).
  for (const { name, text } of workflows) {
    for (const key of ['run', 'script']) {
      for (const body of blocks(text, key)) {
        const hit = body.match(UNSAFE);
        assert.ok(!hit, `${name}: ${key}: expands ${hit?.[0]} inline; pass it through env`);
      }
    }
  }
});

test('standalone-release.yml rejects app versions that are not plain semver before using them', () => {
  // The versions come from the triggering run's package.json files, which a
  // pull request controls; they name files and are written to GITHUB_OUTPUT.
  const prepare = jobs(standaloneReleaseYml).find((job) => job.name === 'prepare');
  assert.ok(prepare, 'expected a prepare job');
  const versionStep = prepare.text.slice(prepare.text.indexOf('- name: Determine version'));
  const check = versionStep.indexOf('is not a plain version');
  assert.ok(check >= 0, 'expected the version step to validate each version');
  assert.ok(
    check < versionStep.indexOf('>> "$GITHUB_OUTPUT"'),
    'the versions must be validated before they are written to GITHUB_OUTPUT'
  );
});

test('standalone-release.yml publishes only for a CI run triggered by a push (GA-3)', () => {
  // is_pr is true only for `pull_request`, so a CI run on any other event would
  // otherwise count as a push; the release job names the event itself.
  const release = jobs(standaloneReleaseYml).find((job) => job.name === 'release');
  assert.ok(release, 'expected a release job');
  const condition = release.text.match(/^ {4}if:(.*)$/m)?.[1] ?? '';
  assert.match(condition, /github\.event\.workflow_run\.event == 'push'/);
  assert.match(condition, /github\.event\.workflow_run\.head_branch == 'main'/);
});

/** A job's own `if:` (indented four spaces), with its continuation lines. */
function jobCondition(jobText) {
  return jobText.match(/^ {4}if:.*\n(?:(?: {6,}.*)?\n)*/m)?.[0] ?? '';
}

/** The jobs a job `needs:`, inline (`[a, b]`) or as a single name. */
function jobNeeds(jobText) {
  const value = jobText.match(/^ {4}needs:\s*(.*)$/m)?.[1] ?? '';
  return value
    .replace(/[[\]]/g, '')
    .split(',')
    .map((name) => name.trim())
    .filter(Boolean);
}

test('no checkout in a workflow_run or pull_request_target workflow names event text as its ref (ESCSUITE-561)', () => {
  // OpenSSF Scorecard's Dangerous-Workflow check flags such a checkout whatever the
  // job's or step's `if:` says, so the commit reaches the checkout another way.
  for (const { name, text } of workflows) {
    const on = text.slice(text.search(/^'?on'?:/m), text.search(/^jobs:/m));
    if (!/^ {2}(workflow_run|pull_request_target):/m.test(on)) continue;
    for (const ref of blocks(text, 'ref')) {
      assert.doesNotMatch(
        ref,
        /github\.event\.(workflow_run|pull_request)/,
        `${name}: a checkout ref expands ${ref.trim()}; Scorecard counts it as untrusted code checkout`
      );
    }
  }
});

test('standalone-release.yml checks out the triggering commit only for a push in this repository (ESCSUITE-561)', () => {
  // workflow_run's `branches:` filter matches the head branch's name, so a fork's
  // pull request from a branch called main would qualify without this guard.
  const all = jobs(standaloneReleaseYml);
  const byName = new Map(all.map((job) => [job.name, job]));
  const ownGuard = (job) => {
    const condition = jobCondition(job.text);
    return (
      /github\.event\.workflow_run\.event == 'push'/.test(condition) &&
      /github\.event\.workflow_run\.head_repository\.full_name == github\.repository/.test(condition)
    );
  };
  // A job runs only when every job it needs succeeded, unless its `if:` says otherwise.
  const guarded = (job) =>
    ownGuard(job) ||
    (!/always\(\)|failure\(\)|!\s*cancelled\(\)/.test(jobCondition(job.text)) &&
      jobNeeds(job.text).some((need) => byName.has(need) && guarded(byName.get(need))));

  const prepare = byName.get('prepare');
  assert.ok(prepare, 'expected a prepare job');
  assert.ok(ownGuard(prepare), 'prepare must run only for a push in this repository');
  assert.match(jobCondition(prepare.text), /github\.event\.workflow_run\.conclusion == 'success'/);

  const checkingOut = all.filter(({ text }) =>
    blocks(text, 'ref').some((ref) => !/^\s*refs\/tags\//.test(ref))
  );
  assert.ok(checkingOut.length > 0, 'expected a job that checks out the triggering commit');
  for (const job of checkingOut) {
    assert.ok(guarded(job), `${job.name} checks out the triggering commit without the same-repository push guard`);
  }
});

test('CODEOWNERS covers /.claude/ (CF-5)', () => {
  const owners = read('.github/CODEOWNERS');
  assert.match(owners, /^\/\.claude\/\s+@\S+/m);
});

test('the PR template asks for a plain Ticket: ESCSUITE-N line, not a Jira link (CF-6)', () => {
  const template = read('.github/PULL_REQUEST_TEMPLATE.md');
  assert.match(template, /^Ticket: ESCSUITE-/m);
  assert.doesNotMatch(template, /atlassian\.net/);
  assert.doesNotMatch(template, /\]\(https?:\/\/[^)]*ESCSUITE-/);
});

// ESCSUITE-514: OpenSSF Scorecard.
const SCORECARD = `${WORKFLOW_DIR}/scorecard.yml`;
const scorecardYml = existsSync(join(repoRoot, SCORECARD)) ? read(SCORECARD) : null;

/**
 * The only jobs, in any workflow, that may mint an OIDC token: the umbrella
 * release job, which signs build-provenance and SBOM attestations
 * (ESCSUITE-401, ESCSUITE-430), and Scorecard's analysis job, which signs the
 * results it publishes (ESCSUITE-514). release.yml signs nothing since
 * ESCSUITE-585. Any other `id-token: write` fails.
 */
const ID_TOKEN_JOBS = [
  'scorecard.yml analysis',
  'standalone-release.yml release',
];

/** The Scorecard API rejects results from a job that runs any other action. */
const SCORECARD_ALLOWED_ACTIONS = [
  'actions/checkout',
  'actions/upload-artifact',
  'github/codeql-action/upload-sarif',
  'ossf/scorecard-action',
  'step-security/harden-runner',
];

test('scorecard.yml runs OpenSSF Scorecard weekly and on pushes to main, and publishes (ESCSUITE-514)', () => {
  assert.ok(scorecardYml, `${SCORECARD} is missing`);
  const on = scorecardYml.slice(scorecardYml.search(/^'?on'?:/m), scorecardYml.search(/^jobs:/m));
  assert.match(
    on,
    /^ {2}schedule:\s*\n\s+- cron:\s*['"]\d{1,2} \d{1,2} \* \* [0-6]['"]/m,
    'expected a weekly schedule (minute hour * * weekday)'
  );
  assert.match(on, /^ {2}push:\s*\n\s+branches:\s*\[\s*['"]?main['"]?\s*\]/m, 'expected push to main');
  assert.doesNotMatch(on, /^ {2}pull_request/m, 'Scorecard publishes from the default branch only');

  const analysis = jobs(scorecardYml).filter(({ text }) => /uses:\s*ossf\/scorecard-action@/.test(text));
  assert.equal(analysis.length, 1, 'expected exactly one job running ossf/scorecard-action');
  const [job] = analysis;
  assert.match(job.text, /^\s+publish_results:\s*true\s*$/m, 'expected publish_results: true');
  assert.match(
    job.text,
    /^ {4}if:.*github\.event\.repository\.default_branch == github\.ref_name/m,
    'expected the job to run on the default branch only'
  );
});

test('scorecard.yml keeps least privilege and the Scorecard API workflow restrictions (ESCSUITE-514)', () => {
  assert.ok(scorecardYml, `${SCORECARD} is missing`);
  const perms = workflowPermissions(scorecardYml);
  assert.ok(
    perms && perms.length === 1 && ['{}', 'read-all'].includes(perms[0]),
    `scorecard.yml: workflow-level permissions must be {} or read-all, got ${perms}`
  );
  assert.doesNotMatch(scorecardYml, /^env:/m, 'scorecard.yml: no workflow-level env');
  assert.doesNotMatch(scorecardYml, /^defaults:/m, 'scorecard.yml: no workflow-level defaults');

  const job = jobs(scorecardYml).find(({ text }) => /uses:\s*ossf\/scorecard-action@/.test(text));
  assert.ok(job, 'expected a job running ossf/scorecard-action');
  const jobPerms = jobPermissions(job.text) ?? [];
  assert.ok(jobPerms.includes('id-token: write'), 'the analysis job needs id-token: write to publish');
  for (const line of jobPerms) {
    assert.ok(
      ['id-token: write', 'contents: read'].includes(line),
      `${job.name}: grants ${line}; only id-token: write (and contents: read) are needed`
    );
  }
  for (const key of ['env', 'defaults', 'container', 'services']) {
    assert.doesNotMatch(job.text, new RegExp(`^ {4}${key}:`, 'm'), `${job.name}: no job-level ${key}`);
  }
  assert.match(job.text, /^ {4}runs-on:\s*ubuntu-/m, `${job.name}: must run on a GitHub-hosted Ubuntu runner`);
  assert.equal(blocks(job.text, 'run').length, 0, `${job.name}: no run: steps are allowed`);
  for (const [, action] of job.text.matchAll(/^\s*(?:- )?uses:\s*([^@\s]+)@/gm)) {
    assert.ok(SCORECARD_ALLOWED_ACTIONS.includes(action), `${job.name}: ${action} is not an approved action`);
  }
  const checkout = job.text.slice(job.text.indexOf('uses: actions/checkout@'));
  assert.match(checkout, /persist-credentials:\s*false/, 'checkout must not persist the token');
});

test('id-token: write is granted only to the jobs that need it, never workflow-wide (ESCSUITE-514)', () => {
  const found = [];
  for (const { name, text } of workflows) {
    assert.ok(
      !(workflowPermissions(text) ?? []).some((line) => /id-token|write-all/.test(line)),
      `${name}: id-token must not be granted at workflow level`
    );
    for (const job of jobs(text)) {
      const perms = jobPermissions(job.text) ?? [];
      if (perms.includes('id-token: write') || perms.includes('write-all')) found.push(`${name} ${job.name}`);
    }
  }
  assert.deepEqual(found.sort(), [...ID_TOKEN_JOBS].sort());
});

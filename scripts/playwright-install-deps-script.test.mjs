/**
 * Tests for scripts/playwright-install-deps.sh (ESCSUITE-583): the retry
 * wrapper every `playwright install-deps` step in `.github/workflows/` runs.
 *
 * The script reaches the system only through `$SUDO` (apt-get, kill, dpkg),
 * `pnpm` and `$SLEEP`, so each test points SUDO at a fake that logs what it
 * was asked to run, puts a fake `pnpm` first on PATH and points SLEEP at a
 * fake that logs the duration and returns at once. GITHUB_STEP_SUMMARY is a
 * temp file and stdout is captured, so the `::error` annotation the failure
 * case prints never reaches a real CI log. The per-attempt bound is real
 * coreutils `timeout`; where that is missing (macOS without coreutils) the
 * tests are skipped. The workflow budget is checked in
 * `playwright-install-deps-retry.test.mjs`.
 *
 * Node's built-in runner, no dependencies:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, test } from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const script = join(here, 'playwright-install-deps.sh');

const hasTimeout = spawnSync('timeout', ['--version']).status === 0;
const skip = hasTimeout ? false : 'coreutils `timeout` is not installed';

// Logs `sudo <args>` and succeeds, except `apt-get update` on the attempts
// listed in FAKE_APT_FAIL (a space-separated list of 1-based attempt numbers).
const FAKE_SUDO = `#!/usr/bin/env bash
echo "sudo $*" >> "$FAKE_LOG"
if [ "$1" = apt-get ]; then
  n=$(( $(cat "$FAKE_DIR/apt-count" 2>/dev/null || echo 0) + 1 ))
  echo "$n" > "$FAKE_DIR/apt-count"
  case " \${FAKE_APT_FAIL:-} " in *" $n "*) exit 100 ;; esac
fi
exit 0
`;

// Logs `pnpm <args>`; call n succeeds once n >= FAKE_PNPM_OK_FROM (0: never).
// Call numbers in FAKE_PNPM_HANG hang (as a stalled apt mirror would).
const FAKE_PNPM = `#!/usr/bin/env bash
echo "pnpm $*" >> "$FAKE_LOG"
n=$(( $(cat "$FAKE_DIR/pnpm-count" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$FAKE_DIR/pnpm-count"
case " \${FAKE_PNPM_HANG:-} " in *" $n "*) exec sleep 60 ;; esac
ok=\${FAKE_PNPM_OK_FROM:-0}
[ "$ok" != 0 ] && [ "$n" -ge "$ok" ] && exit 0
exit 1
`;

const FAKE_SLEEP = `#!/usr/bin/env bash
echo "sleep $*" >> "$FAKE_LOG"
`;

let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'pw-install-deps-'));
  for (const [name, body] of [
    ['fake-sudo', FAKE_SUDO],
    ['pnpm', FAKE_PNPM],
    ['fake-sleep', FAKE_SLEEP],
  ]) {
    writeFileSync(join(dir, name), body);
    chmodSync(join(dir, name), 0o755);
  }
  writeFileSync(join(dir, 'summary.md'), '');
  writeFileSync(join(dir, 'log'), '');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function run(browsers, env = {}) {
  const result = spawnSync('bash', [script, ...browsers], {
    encoding: 'utf8',
    timeout: 60_000,
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      HOME: process.env.HOME,
      FAKE_DIR: dir,
      FAKE_LOG: join(dir, 'log'),
      SUDO: join(dir, 'fake-sudo'),
      SLEEP: join(dir, 'fake-sleep'),
      GITHUB_STEP_SUMMARY: join(dir, 'summary.md'),
      ...env,
    },
  });
  return {
    ...result,
    log: readFileSync(join(dir, 'log'), 'utf8').trim().split('\n').filter(Boolean),
    summary: readFileSync(join(dir, 'summary.md'), 'utf8'),
  };
}

const UPDATE = 'sudo apt-get update';
const install = (browsers) =>
  `pnpm --filter=@escapesuite/e2e exec playwright install-deps ${browsers}`;

test('a success on attempt 3 exits 0 after waiting 60 s and 120 s', { skip }, () => {
  const r = run(['chromium'], { FAKE_PNPM_OK_FROM: '3' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const sleeps = r.log.filter((line) => line.startsWith('sleep '));
  assert.deepEqual(sleeps, ['sleep 60', 'sleep 120']);
  assert.match(r.stdout, /::warning::playwright install-deps chromium failed \(attempt 1\/4\)/);
  assert.match(r.stdout, /::warning::playwright install-deps chromium failed \(attempt 2\/4\)/);
  assert.doesNotMatch(r.stdout, /::error/);
  assert.equal(r.summary, '');
});

test('apt-get update runs before every install-deps attempt', { skip }, () => {
  const r = run(['firefox', 'webkit'], { FAKE_PNPM_OK_FROM: '3' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const steps = r.log.filter((line) => line === UPDATE || line.startsWith('pnpm '));
  assert.deepEqual(steps, [
    UPDATE,
    install('firefox webkit'),
    UPDATE,
    install('firefox webkit'),
    UPDATE,
    install('firefox webkit'),
  ]);
});

test(
  'a failed attempt is cleaned up before the next: group kill, then dpkg, then the wait',
  {
    skip,
  },
  () => {
    const r = run(['chromium'], { FAKE_PNPM_OK_FROM: '2' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const between = r.log.slice(r.log.indexOf(install('chromium')) + 1, r.log.lastIndexOf(UPDATE));
    assert.equal(between.length, 3, between.join('\n'));
    assert.match(between[0], /^sudo kill -KILL -- -\d+$/);
    assert.equal(between[1], 'sudo timeout -k 10s 50s dpkg --configure -a');
    assert.equal(between[2], 'sleep 60');
  },
);

test('a failed apt-get update fails that attempt without running install-deps', { skip }, () => {
  const r = run(['chromium'], { FAKE_APT_FAIL: '1', FAKE_PNPM_OK_FROM: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(
    r.log.filter((line) => line === UPDATE || line.startsWith('pnpm ')),
    [UPDATE, UPDATE, install('chromium')],
  );
  assert.match(r.stdout, /failed \(attempt 1\/4\)/);
});

test('a hung attempt is cut off at its own bound and the next one runs', { skip }, () => {
  const started = Date.now();
  const r = run(['chromium'], {
    ATTEMPT_TIMEOUT: '1s',
    FAKE_PNPM_HANG: '1',
    FAKE_PNPM_OK_FROM: '2',
  });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.ok(Date.now() - started < 20_000, 'the hung attempt was not cut off at 1 s');
  assert.match(r.stdout, /failed \(attempt 1\/4\)/);
});

test('four failures report a CI infrastructure failure and exit 1', { skip }, () => {
  const r = run(['chromium'], { FAKE_PNPM_OK_FROM: '0' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.equal(r.log.filter((line) => line.startsWith('pnpm ')).length, 4);
  assert.deepEqual(
    r.log.filter((line) => line.startsWith('sleep ')),
    ['sleep 60', 'sleep 120', 'sleep 240'],
  );
  assert.match(
    r.stdout,
    /^::error title=CI infrastructure \(not a test failure\)::playwright install-deps chromium failed after 4 attempts over \d+ min; no test ran$/m,
  );
  assert.match(r.summary, /CI infrastructure failure \(not a test failure\)/);
  assert.match(r.summary, /playwright install-deps chromium/);
  assert.match(r.summary, /4 attempts/);
});

test('no browsers is a usage error', { skip }, () => {
  const r = run([]);
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
  assert.deepEqual(r.log, []);
});

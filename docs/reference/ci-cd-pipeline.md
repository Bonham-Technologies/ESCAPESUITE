<!-- Moved verbatim from CLAUDE.md on 2026-10-19. Edit here; CLAUDE.md only indexes this file. -->
# CI/CD Pipeline

GitHub Actions workflow (`.github/workflows/ci.yml`) runs on every push and PR:

Eleven jobs (`e2e` a matrix of four shards), with `ci-status` as the single required check. The benchmarks live in a separate workflow, `perf.yml`, which is informational and was never one of its dependencies:

| Job | Purpose | Runs On |
|-----|---------|---------|
| `lint-and-typecheck` | Security audit + ESLint (`--max-warnings 0`: a warning fails it, ESCSUITE-346) + TypeScript (shared, plan, craft, artist, headless-artist, e2e) | PRs and pushes |
| `test` | Unit tests with coverage | PRs and pushes |
| `build` | Production builds, bundle size report, the landing page's JavaScript ceiling (`bundle-size.mjs --check`, ESCSUITE-673; see `performance-benchmarks.md`), packs + uploads the headless-artist kit | PRs and pushes |
| `kit-docker` | Builds the reference headless-artist Docker image and smoke-tests it (a real `docker run` render + `--version`) | PRs and pushes |
| `standalone` | Offline single-file builds + standalone E2E, then the combined `dist/` build + production-layout (single-origin) E2E | PRs and pushes |
| `e2e` | Full Playwright suite (journey included), split over four `--shard` jobs `e2e (1/4)` … `e2e (4/4)`, + headless-artist Chromium tests (shard 1); each lists its pass-on-retry tests (see below, ESCSUITE-541) | PRs and pushes |
| `e2e-report` | Merges the e2e shards' flaky lists into the `e2e-flaky` artifact; a report, not a `ci-status` need | Whenever `e2e` ran |
| `e2e-cross-browser` | The e2e specs a PR adds or changes, in Firefox and WebKit (plus the accessibility suite on a Playwright bump); a no-op success when there are none (see below, ESCSUITE-478) | PRs (no-op on pushes) |
| `speech-model` | The speech model folder suite (ESCSUITE-607): assembles the Whisper base model folder from `apps/e2e/.speech-model` (cached by `actions/cache`, keyed on the manifest and that script), or downloads it once (3 attempts with backoff) and checks every SHA-256; builds `dist/` and the offline files; runs `playwright.speech-model.config.ts`: the air-gapped transcription on the offline file, Chromium, Firefox and WebKit against `serve-dist` with the network off, the network-silence check, and the 10-minute timing test (see below) | PRs and pushes |
| `deploy` | Vercel deployment (`vercel build`, then `scripts/verify-vercel-output.mjs` refuses an output without the hashed CSP, then `vercel deploy --prebuilt`; CLI pinned, ESCSUITE-543; then `scripts/verify-live-csp.mjs` checks the headers the deployment actually serves: the CSP, ESCSUITE-550, and CRAFT's and ARTIST's `Connection-Allowlist`, ESCSUITE-512) | After E2E passes, for pushes and PRs from this repository's own branches (skipped for Dependabot and for forks: their PRs get no secrets) |
| `secret-scan` | gitleaks over the commits a PR adds or a push brings, redacted; report-only, not a `ci-status` need (see **Secret scan** below, ESCSUITE-592) | PRs and pushes |
| `ci-status` | Summary/gate job; `if: always()`, so it is never skipped | PRs and pushes |

**The release PR runs on `pull_request`** (ESCSUITE-547). `ci.yml` triggers on `push` and
`pull_request` only. It used to trigger on `pull_request_target` as well, only so the changesets
"Version Packages" PR (opened with `GITHUB_TOKEN`) got `ci-status`. GitHub blocks
`pull_request_target` by default on public repositories from 2026-12-02
([changelog](https://github.blog/changelog/2026-11-02-pull_request_target-blocked-by-default-december-2)),
and on that day (PR #1194) each push by `github-actions[bot]` to `changeset-release/main` fired
ordinary `pull_request` runs of CI, DCO and Perf instead. Those runs wait as `action_required`
until the owner approves them ("Approve and run" under Actions, or
`gh api -X POST repos/Bonham-Technologies/ESCAPESUITE/actions/runs/<run-id>/approve`), then run
like any other PR's: every job, `deploy`'s preview included (the head branch is in this
repository), and then `ci-status`. So the trigger, its actor and fork filters on the two entry
jobs, the `ref:` expressions that checked out the PR head on that event, and `ci-status`'s name
expression are gone.

- **How the next Version Packages PR gets `ci-status`.** The Release workflow pushes
  `changeset-release/main` and opens or updates the PR nightly and when run by hand, not on
  every merge (ESCSUITE-575, **Release PR cadence** below). Approve the waiting CI run for that
  push (each new push to the branch needs its own approval); the run reports `ci-status` on the
  PR's head commit, and the PR merges like any other.
- **`ci-status` is never skipped** (ESCSUITE-477). `main`'s ruleset requires a check run named
  `ci-status` (strict), and GitHub counts a skipped check run as passing. While `ci.yml` also ran
  on `pull_request_target`, every job was skipped on that event for any PR but the bot's, and
  until ESCSUITE-477 the skipped check run was named `ci-status`, so the gate was met seconds
  after a push, before the real `pull_request` run finished; auto-merge merged Dependabot #1102
  and #1104 that way. ESCSUITE-477 gave the job a name expression that was `ci-status` only when
  it ran. With that event gone there is nothing to skip it on: the job is named the literal
  `ci-status` and has `if: always()`, so it runs on every push and PR whatever its needs
  concluded, and its script fails unless they passed. Never give it a narrower `if:`: a skipped
  `ci-status` passes the ruleset. `gh api repos/{owner}/{repo}/commits/<sha>/check-runs?check_name=ci-status
  --jq '.check_runs[].conclusion'` must never print `skipped`.
- **Guarded by** `scripts/ci-status-required-check.test.mjs` (`pnpm test:scripts`): no workflow
  mentions `pull_request_target`, `ci.yml` triggers on `push` and `pull_request` only, the only
  job named `ci-status` is `ci.yml`'s and its `if:` is exactly `always()`, and its name is the
  literal `ci-status` for a push and for a `pull_request` from the owner, Dependabot, a fork and
  `github-actions[bot]`. `scripts/dco-check.test.mjs` separately checks that `dco.yml` does not
  use the trigger.

**The speech model job** (ESCSUITE-607). `speech-model` needs `lint-and-typecheck` and `test`, has no job-level `if:`, reads only (`permissions: contents: read`, checkout with `persist-credentials: false`), has a 90-minute `timeout-minutes`, and `ci-status` checks its result by name (`needs.speech-model.result` must be `success`). The model files are never in the repository: `apps/e2e/scripts/speech-model-fixture.mjs` restores them from the cache or fetches the model files from the pinned Hugging Face revision and copies the runtime `.wasm` from the installed `onnxruntime-web` package, and refuses any file whose SHA-256 differs from `apps/artist/src/core/speechModel/manifest.json`. The download happens before any test runs; the tests themselves switch the network off. **A Hugging Face outage while the cache is cold turns `ci-status` red**; re-run the job once the host is back (the cache then holds the files for later runs). Download them locally with `node apps/e2e/scripts/speech-model-fixture.mjs` (or `--from <dir>` to copy a folder you carried, `--check` to verify only).

- **The `test` job checks out full history** (`fetch-depth: 0`, ESCSUITE-616). `pnpm test:scripts`
  includes `scripts/how-it-is-built.test.mjs`, which rebuilds the generated figures on
  `docs/HOW-IT-IS-BUILT.md` from `main`'s commits at the stamped sha and skips on a shallow clone.
  With a shallow checkout the figures could go stale without `ci-status` noticing. A run's log
  shows `# how-it-is-built: rebuilt the figures at <sha> and they match`, not `skipped the
  rebuild`. The check reads only the stamp's own history, which the PR's merge ref contains, so it
  needs no separate `origin/main` fetch. Guarded by `scripts/test-job-full-history.test.mjs`.

The `pnpm perf` benchmarks run from `.github/workflows/perf.yml` instead: pushes to `main`/`dev`, PRs labelled `perf`, and `workflow_dispatch`; informational only, never gates, skipped for Dependabot.

The nightly (`.github/workflows/nightly.yml`, ESCSUITE-353) is a third workflow, also outside `ci-status`:

| Workflow / job | Purpose | Runs On |
|-----|---------|---------|
| `nightly.yml` / `nightly` | The timeline property tests at 5,000 runs + the air-gapped journey on the offline files + the production-layout suite on the intranet build | 11:00 UTC daily (`schedule`, on `main`) and `workflow_dispatch` |
| `nightly.yml` / `e2e (n/4)` | Full e2e in Chromium, Firefox and WebKit, in four shards, with the soak at 200 cycles / 30 reloads | As `nightly` |
| `nightly.yml` / `e2e-report` | Joins the shards' flaky lists into `nightly-e2e-flaky` | After `e2e`, whatever its shards concluded |
| `nightly.yml` / `stig` | Record, edit, export and reopen in a browser set up to the DISA Chrome STIG, without and then with the policy; then record and edit with screen, camera and microphone capture turned off, as the CIS benchmark does, and with the suite's address allowed | As `nightly` |
| `nightly.yml` / `firefox-esr` | Record, hand off, export and play back in the Firefox ESR that Mozilla ships, on the intranet build and on the offline files | As `nightly` |
| `nightly.yml` / `stig-windows (chrome\|msedge)` | The same browser setup in the Chrome and Edge installed on Windows: is saved work deleted on close, and does an allowlist keep it | As `nightly` |

The DCO check (`.github/workflows/dco.yml`, ESCSUITE-419) is a fourth workflow, also outside `ci-status`. Its job `DCO / sign-off` runs `node scripts/dco-check.mjs <base> <head>` on every PR from a fork and fails if a non-merge commit lacks a `Signed-off-by:` trailer matching its author email; commits by `[bot]` authors (Dependabot, the changesets bot) are exempt. PRs from branches in this repository skip the job (it shows as skipped): only people with write access can push here, so this matches the fleet's `members: false` DCO rule (ESCSUITE-424). It is informational until the owner adds it to `main`'s ruleset. Contributors' rules are in `CONTRIBUTING.md`.

The reproducible-build check (`.github/workflows/reproducible-build.yml`, ESCSUITE-509) is a fifth workflow, also outside `ci-status`. On every push to `main`/`dev` and every PR, its one job checks the commit out twice (`first/` and `second/elsewhere/escapesuite/`), runs `pnpm install --frozen-lockfile` and `pnpm build:standalone` in each, the second with another `TZ`, locale and `umask 077`, and then runs `node scripts/compare-builds.mjs first second/elsewhere/escapesuite`, which fails on any byte difference in `apps/{craft,artist}/dist/index.html` and prints the first differing offset. It is informational until the owner adds it to `main`'s ruleset (or folds it into `ci-status`). What is and is not reproducible, and the user's rebuild steps: `docs/VERIFY.md`, step 6. Tests: `scripts/compare-builds.test.mjs` (the script) and `scripts/reproducible-build.test.mjs` (the wiring, `.gitattributes` and the `NODE_ENV` pin).

The Scorecard workflow (`.github/workflows/scorecard.yml`, ESCSUITE-514) is a sixth workflow, also outside `ci-status`. Every Monday and on every push to `main`, its one job runs OpenSSF Scorecard (`ossf/scorecard-action`) on the default branch and publishes the results to `api.scorecard.dev`, which feeds the README badge. It holds `id-token: write` to sign them, with `permissions: {}` at workflow level, and keeps to the Scorecard API's workflow restrictions (no `run:` steps, approved actions only). The restrictions, the scores and what a low score means: `docs/reference/scorecard.md`. Test: `scripts/oss-workflow-hardening.test.mjs`.

**Secret scan** (`secret-scan`, ESCSUITE-592):
- **What it scans.** gitleaks in `gitleaks git` mode, over the new commits only:
  - **Pull request:** the checkout is GitHub's merge commit for the PR; the job checks it has
    two parents and scans `HEAD^1..HEAD^2`, which is the base branch's tip to the PR's head. It
    does not use the payload's `base.sha`, which goes stale once the branch merges `main`.
  - **Push** (`main`, `dev`): `before..sha`. When `before` is all zeros (a new branch) or not in
    the history (a force push), it scans the pushed commit alone (`-1 <sha>`) and logs a notice.
  - `git log -p` shows no diff for a merge commit, so a merge commit's own changes (conflict
    resolutions) are not scanned. The commits it brings in are. `main` takes squash merges, so a
    push there is one ordinary commit.
- **Fails closed on a bad range.** gitleaks exits 0 with an empty report when `git log` can't read
  the range, so the job first checks both ends with `git cat-file -e`, then fails the step on any
  `ERR` line in gitleaks' log, with "Scan incomplete" in the summary.
- **Output.** `--redact`, never `-v` (verbose prints each finding), and the JSON report is never
  printed. `scripts/gitleaks-summary.mjs` reads only each finding's rule, file, line and commit.
  It writes one `::warning` annotation per finding, on its file and line, and a
  table in the job summary, each with the finding's `.gitleaksignore` line. File names are escaped for workflow commands and Markdown. The summary
  and annotations are written before the step fails. Tests: `scripts/gitleaks-summary.test.mjs`
  and `scripts/secret-scan-workflow.test.mjs`.
- **Allowed findings.** A new entry in `.gitleaksignore` for a checked fixture uses the commit-less
  form `<file>:<rule>:<line>`, as the summary prints it. The full fingerprint
  (`<commit>:<file>:<rule>:<line>`, the form of the older entries there) does not work for a PR:
  the PR's scan reports the PR branch's commit, but the squash merge lands the change on `main` as
  a new commit, so the push scan flags it again. The commit-less form matches the file, rule and
  line in any commit (so it also allows that rule on that line if the file changes later).
  gitleaks reads `.gitleaksignore`, and any `.gitleaks.toml`, from the scanned checkout, so **a PR can silence its own finding** by adding a
  line there, as it can by editing the workflow. Review changes to those files before relying on
  the job as a gate.
- **Pinned release.** The job downloads `gitleaks_<version>_linux_x64.tar.gz` and the release's
  checksums file. It checks the tarball against both that file and the `GITLEAKS_SHA256` written
  in `ci.yml`, then unpacks it. To bump: set `GITLEAKS_VERSION`, then take the new sha256 from
  `https://github.com/gitleaks/gitleaks/releases/download/v<version>/gitleaks_<version>_checksums.txt`
  (the `linux_x64.tar.gz` line), check it, and set `GITLEAKS_SHA256`. The job needs no token or
  secret (`permissions: contents: read`, `persist-credentials: false`), so it runs for forks and
  Dependabot too.
- **Report-only for now.** `secret-scan` is not one of `ci-status`'s needs, and it has
  `continue-on-error: true`, so a finding marks the job but fails neither the CI run nor
  `ci-status`. That matters because `standalone-release.yml` starts only after a successful CI
  run. **To make it blocking** (the owner's call), drop `continue-on-error`, add `secret-scan` to
  `ci-status`'s `needs:` and add a `needs.secret-scan.result` check to its script. Settle these
  first: review of `.gitleaksignore` changes (a PR can silence its own finding, above), and the
  ignore form, so that every entry added for a PR is commit-less, or the push to `main` after its
  squash merge fails. `scripts/secret-scan-workflow.test.mjs` accepts either
  state but not a mix.

**Nightly** (ESCSUITE-353):
- **What the `nightly` job runs**, in order:
  1. The ESCSUITE-349 timeline property tests
     (`apps/artist/src/store/__tests__/timelineInvariants.property.test.ts`) with
     `ARTIST_FUZZ_RUNS=5000` and `ARTIST_FUZZ_SEED` = the run id mod 2³¹−1 (or the dispatch's
     `seed` input). The seed is printed by the "Pick property-test seed" step and by the test itself.
  2. Even if those fail: `pnpm build:standalone`, then the ESCSUITE-531 air-gapped journey
     (`apps/e2e/tests/standalone/air-gapped.spec.ts`, `docs/user/offline.md`) under
     `playwright.standalone.config.ts` in Chromium, with `--output=test-results/air-gapped`, so
     step 3 does not empty it, and `PULSE_SERVER` pointed nowhere so Chromium stays off any audio
     server. `playwright.config.ts` ignores `tests/standalone/`, hence the separate step;
     `ci.yml`'s `standalone` job runs the same spec on every PR. Read a failure in this step's log.
  3. Even if those fail: `pnpm build:intranet` (ESCSUITE-631), then the production-layout suite
     (`playwright.production.config.ts`, Chromium) on that build, with
     `--output=test-results/intranet` and `PULSE_SERVER` pointed nowhere, as in step 2. On it,
     `network-silence.spec.ts` fails on any request that is not a finished same-origin GET
     answered 200 or 304, the intranet build's proof that its pages talk only to your server
     (`docs/user/offline.md`); the other specs take their intranet branches
     (`apps/e2e/utils/distFlavour.ts`). `ci.yml` runs the suite on the hosted build only. It comes
     after step 2 because `build:intranet` rebuilds `apps/*/dist` over the offline builds. Read a
     failure in this step's log. Wiring test: `scripts/intranet-nightly.test.mjs`.
- **The `e2e` job** (ESCSUITE-727) runs beside it, as four shards on four runners, each
  `pnpm test:e2e:browsers --shard=<n>/4` (projects `chromium`, `chromium-strict`, `firefox`,
  `webkit`) with `CI=true`, `E2E_CROSS_BROWSER=1` (otherwise `playwright.config.ts` drops the
  Firefox/WebKit projects under `CI`), `E2E_NIGHTLY=1` (includes specs tagged `@nightly`, which
  every other run skips through `grepInvert`), and `SOAK_CYCLES=200` / `SOAK_RELOADS=30` for
  `tests/escapeartist/soak.spec.ts` (PR defaults 25 / 10). Per-browser gaps stay each spec's own
  `test.skip(browserName …, reason)`; the soaks are Chromium-only that way.
  - Playwright cuts the shards by number of tests, project by project, so a shard holds parts of
    one or two browsers and they differ in length. A red shard does not stop the others.
  - **Adding a shard:** when one takes more than two thirds of its limit, raise `E2E_SHARD_TOTAL`,
    the matrix and the `flaky-<n>` lines in `e2e` and `e2e-report`; `scripts/nightly-shards.test.mjs`
    fails until they agree.
  - `e2e-report` gets each shard's flaky list as a job output, not as an artifact: downloading one
    needs `actions/download-artifact` in `nightly.yml`'s section of `actions.lock`. A shard with no
    list (or one over 100 KB), or with no readable report (stopped at its time limit), makes the
    merged file say `reportMissing: true`.
- **The `stig` job** (ESCSUITE-654, `playwright.stig.config.ts`, `testing.md`) runs beside it: it
  builds the intranet flavour and the offline files, runs the suite as the control
  (`STIG_RUN=control`), installs the policy with `sudo` (`apps/e2e/scripts/stig-policy.mjs`) and runs
  the same suite again (`STIG_RUN=policy`), even when the control was red. A job of its own because
  the policy is machine-wide. No secret, and the
  workflow's read-only permissions. A failure fails the workflow and is read in the step's log,
  with `nightly-stig-results` (7 days); a red control run means the app or the test broke, not the
  policy. Wiring test: `scripts/stig-nightly.test.mjs`.
  After that it removes the STIG's policy and runs the CIS suite three times on the same builds
  (ESCSUITE-737, `playwright.cis.config.ts`, `testing.md`, "CIS tests"): without the three capture
  settings, with them, and with the suite's addresses allowed (`apps/e2e/scripts/cis-policy.mjs`). A
  red run stops none of the others. Here rather than in a job of its own because it needs the same
  two builds. Wiring test: `scripts/cis-nightly.test.mjs`.
- **The `stig-windows` jobs** (ESCSUITE-729) do the same on `windows-latest`, one in the Chrome and one
  in the Edge the image comes with, for the two specs about saved work: control, policy, then
  policy with the allowlist (`testing.md`, "STIG tests"). The policy goes in the registry. It is
  also the only job that builds the apps on Windows. The image updates its browsers by itself, so
  a red run can mean that a browser changed: read the lines that start with `STIG` in the log.
- **The `firefox-esr` job** (ESCSUITE-736) runs beside them: does the suite work in the Firefox a Red
  Hat Enterprise Linux desktop has? Playwright drives only the Firefox it patches itself, so
  `apps/e2e/scripts/firefox-esr.mjs` downloads the ESR pinned in `apps/e2e/fixtures/firefox-esr.json`,
  checks its SHA-256 before unpacking it (a cached copy too), and drives it over WebDriver BiDi, which every Firefox has
  (`firefox-bidi.mjs`; no driver to install, no npm package). What it records, exports and plays back,
  and what it cannot show: `testing.md`, "Firefox ESR". It needs a display (`xvfb-run`; headless
  Firefox has no screen to capture) and a sound output (**Audio sink**, below). No secret, and the
  workflow's read-only permissions. The table of steps is in the log and on the summary page;
  `nightly-firefox-esr` (30 days, green nights too) has the results, the exported files' facts and a
  picture of the page when a step failed. Wiring test: `scripts/firefox-esr-nightly.test.mjs`.
- **Moving the Firefox ESR pin.** The pin never moves by itself. In a pull request, set `version`,
  `url` and `sha256` in `fixtures/firefox-esr.json`; the checksum is the `linux-x86_64` line of
  `SHA256SUMS` in that release's folder on `archive.mozilla.org`. Run the check (`testing.md`), and
  start the Nightly by hand on the branch. Move it when Mozilla ships a new ESR line (about once a
  year), and for a minor release when it is no trouble. The README, the FAQ, "Getting started" and
  `SUPPORTED_BROWSERS` name the lowest version measured, so moving the pin does not change them; name
  the new one when Mozilla stops supporting the line they name.
- **Audio sink** (ESCSUITE-389): in each `e2e` shard, before the tests, "Start a PulseAudio sink" installs
  PulseAudio and starts it with a silent sink. The runner has no sound device, and without one
  Firefox's AudioContext never leaves `suspended`, so CRAFT's recorder waits on `resume()` forever
  and every Firefox recording test times out at Start. The sink is `module-pipe-sink` with
  `use_system_clock_for_timing=yes` (ESCSUITE-396), not `module-null-sink`: on the null sink an
  unmuted `<video>` in Firefox stalls at `currentTime` 0 or crawls, so ARTIST's preview never
  plays. Headless Chromium falls back to a fake audio output when it finds no audio server,
  and stays off PulseAudio (ESCSUITE-389 found its `<video>` clock stalled on the null sink; the
  A/V fixture and soak specs failed). The e2e step sets
  `E2E_PULSE_NULL_SINK=1`, and `playwright.config.ts` then gives the Chromium projects an
  unreachable `PULSE_SERVER`. Locally, in a cloud container: `apt-get install -y pulseaudio &&
  pulseaudio --start && pactl load-module module-pipe-sink sink_name=pipe file=/tmp/pulse.fifo
  use_system_clock_for_timing=yes && pactl set-default-sink pipe` before running the `firefox`
  project; while PulseAudio is running, set
  `E2E_PULSE_NULL_SINK=1` for any Chromium run of this config (the other configs, such as
  av-drift, have no such switch, so stop PulseAudio with `pulseaudio --kill` before them).
- **Not in the nightly:** the responsive projects (`mobile-*`, `tablet-*`; the Chromium ones still
  run in every PR's `e2e` job) and the headless-artist Chromium tests (also in `ci.yml`'s `e2e`).
- **Setup** mirrors `ci.yml`'s `e2e` job (pnpm action pin, Node 24, pnpm cache, the capped and retried
  browser and apt installs). The `e2e` shards install Chromium, Firefox and WebKit under their own
  browser cache key (`playwright-all-…`), so they never fill the Chromium-only cache that `ci.yml` and
  the other nightly jobs share.
- **Output.** The run's summary page has one part per job (`apps/e2e/scripts/report-nightly.mjs`;
  tests: `report-nightly.test.mjs`, which also guards the workflow's key tokens): `nightly` the
  property-test seed with its replay command, each `e2e` shard its tests that failed on all attempts
  and its flaky list, and `e2e-report` the whole run's flaky list (`report-flaky.mjs`). Artifacts:
  `nightly-playwright-report-shard-<n>` (HTML report, 30 days), `nightly-e2e-flaky` (the merged list,
  30 days), and on failure `nightly-test-results` and `nightly-test-results-shard-<n>` (7 days).
- **Gating.** Not part of `ci-status`; it never blocks a PR. Autopilot treats a red nightly on `main`
  as a red `main` (`.claude/rules/autopilot.local.md`, "Main must stay green, step 1").
- **Time.** Measured on the first sharded run (2026-12-25, browser caches warm): `nightly` 5 min of
  its 60; the `e2e` shards 38, 29, 23 and 16 min of their 75; `e2e-report` 10 s; `stig` 3 min of its
  60; `stig-windows` about 5 min of its 45 (ESCSUITE-729). `firefox-esr` took under 3 min of its 75 on its first run (2026-12-30), the check itself 73 s. The whole run took 38 min and about 114 runner minutes. Before the split (ESCSUITE-727) one job
  took 87–113 min on the six scheduled runs of 2026-12-18 to 2026-12-23, and on 2026-12-24 its
  120-minute limit cancelled it with no test failing.
- **Re-running with a given seed.** Actions → Nightly → "Run workflow" → `seed` = the seed from the
  failing run's summary, or `gh api -X POST repos/{owner}/{repo}/actions/workflows/nightly.yml/dispatches
  -f ref=main -f 'inputs[seed]=<seed>'`. "Re-run jobs" on the failing run reuses its run id and so
  its seed. Locally:
  `ARTIST_FUZZ_SEED=<seed> ARTIST_FUZZ_RUNS=5000 pnpm --filter=@escapesuite/artist exec vitest run src/store/__tests__/timelineInvariants.property.test.ts`.
  The soak at nightly size:
  `SOAK_CYCLES=200 SOAK_RELOADS=30 pnpm --filter=@escapesuite/e2e exec playwright test tests/escapeartist/soak.spec.ts --project=chromium-strict`.

**Changed specs in Firefox and WebKit** (`e2e-cross-browser`, ESCSUITE-478):
- **Why.** `e2e` runs Chromium only and the full Firefox/WebKit suite runs only in the Nightly,
  so a PR that added a regression spec passed `ci-status`, merged, and turned the next Nightly
  red in another browser (reverts #1078 and #1119, both WebKit; #1061, a Playwright bump whose
  Firefox crashed under axe, ESCSUITE-453).
- **What it runs.** On a pull request, "Pick changed specs" runs
  `node apps/e2e/scripts/changed-specs.mjs --base <PR base sha>` on the runner's own Node, before
  any install. It reads `git diff --name-status <base>...HEAD -- apps/e2e/tests/` and keeps every
  added, modified or renamed `*.spec.ts` under `apps/e2e/tests/`, except the folders
  `playwright.config.ts` ignores (`standalone/`, `production/`, `perf/`); deleted files and
  non-spec files are dropped. When the PR changes the `@playwright/test` or `playwright` line of
  any `package.json` (a Dependabot bump brings new Firefox and WebKit builds), it adds the
  accessibility suite: every spec in `tests/accessibility/` and every spec that runs axe
  (imports `utils/accessibility` or `@axe-core/playwright`), about 260 tests over both browsers.
  The job then runs `playwright test <specs> --project=firefox --project=webkit
  --pass-with-no-tests` from `apps/e2e` with `CI=true`, `E2E_CROSS_BROWSER=1` and
  `E2E_PULSE_NULL_SINK=1`: the Nightly's projects and retries (2), each spec's own
  `test.skip(browserName …)` honoured. `@nightly` tests stay out, as in every non-nightly run.
  The step summary lists each spec and why it runs.
- **No-op path.** With no spec to run (most PRs), or on a push (the Nightly covers `main`; the
  step skips the script there), "Pick changed specs" outputs `count=0` and every later step is
  skipped by its own `if:`, so the job succeeds in well under a minute and adds no browser
  time. It has no job-level `if:` on purpose: `ci-status` fails any need whose result is not `success`, so a skipped job would block every PR.
  Like every job, it hangs off `lint-and-typecheck` and `test` (not `build`; it starts its own dev
  servers), so it runs beside `e2e`.
- **Safety.** The spec list reaches the run step through `env` and is word-split there, so the
  script refuses (exits 1, failing the job) any spec path with characters other than
  `A-Z a-z 0-9 . _ - /`; it reads git's `-z` output so an odd name is checked as itself. The job
  runs the PR's code with a read-only token (`permissions: contents: read`), no secrets, and
  checks out with `persist-credentials: false`.
- **Setup** mirrors the Nightly: the capped and retried `playwright install firefox webkit` and
  `install-deps firefox webkit`, and the same PulseAudio pipe sink (see **Audio sink** above),
  without which Firefox recording tests time out at Start. Browser cache key
  `playwright-firefox-webkit-…`, restoring from the Nightly's `playwright-all-…` cache on a miss.
- **Output.** `e2e-cross-browser-flaky` (the `report-flaky.mjs` list; the steward's recipe reads
  `e2e-flaky` and is unaffected), `playwright-report-cross-browser` (30 days) and
  `test-results-cross-browser` (on failure, 7 days).
- **Cost.** One regression spec (16 tests over both browsers) took 81 s locally, dev-server start
  included; add about 2–3 min of setup on a runner. A Playwright bump's accessibility suite is
  an estimated 15–20 min. Replace these with measured CI times once runs exist.
- **Locally:** `node apps/e2e/scripts/changed-specs.mjs --base origin/main` prints the list;
  `CI=true E2E_CROSS_BROWSER=1 pnpm --filter=@escapesuite/e2e exec playwright test <specs>
  --project=firefox --project=webkit` runs it (start the PulseAudio sink first for Firefox).
  Tests: `apps/e2e/scripts/changed-specs.test.mjs` (`pnpm test:scripts`), which also checks the
  job's wiring in `ci.yml`.
- **Not covered:** a PR that changes only a helper in `apps/e2e/utils/`, `playwright.config.ts`
  or app code runs nothing here; the Nightly still catches those.

**CI Optimizations:**
- Concurrency control cancels in-progress runs when new commits are pushed to a PR or to
  `dev`. Pushes to `main` are grouped by commit SHA, so every merged commit runs to the end
  and gets its own `ci-status` verdict (ESCSUITE-382; before, a burst of merges cancelled
  all but the last run). Because main runs can now overlap, the `deploy` job runs
  production deploys one at a time (`deploy-production` group) and skips a commit that
  `main` has already moved past, so an older commit never replaces a newer one in
  production. `standalone-release.yml`'s `release` job applies the same check, so only
  main's head creates or re-marks the `latest` release. With three or more merges inside
  one run's length, GitHub keeps one running and one pending deploy, so a middle commit's
  deploy is cancelled: its `ci-status` is still a real verdict, but the run concludes
  `cancelled` and it gets no standalone release (the newer commit does). `Perf` still
  cancels superseded main runs; it is informational.
- Combined lint + type-check + audit saves ~30s of runner setup overhead
- `standalone` builds the offline bundles once, uploads the `standalone-builds`
  artifact (consumed cross-run by `standalone-release.yml`), then tests that
  same build. It then runs `pnpm build:deploy` and the production-layout suite —
  last, because that build overwrites `apps/*/dist` with the hosted bundles
- `build` also runs `pnpm --filter=@escapesuite/headless-artist run pack:kit` and
  uploads the tarball as the `headless-artist-kit` artifact (consumed cross-run
  by `standalone-release.yml`, same pattern as `standalone-builds`)
- `e2e` runs as four shards (ESCSUITE-541; see **E2E shards** below)
- Playwright browsers are cached across runs (~1min savings); `e2e` also runs on
  pushes to `main`, so the cache is written from the base branch and fresh PR
  branches can restore it. `services/headless-artist` pins the same Playwright
  version (1.66.1) as `apps/e2e`, so its Chromium tests share that cache
- Playwright browser download and apt system-deps are separate steps, each with
  a plain-bash retry, so an apt stall fails fast instead of hanging the job.
  The browser download step has `timeout-minutes: 8`. Every system-deps step
  (in `ci.yml`'s `standalone`, `e2e` and `e2e-cross-browser` jobs, `nightly.yml`
  and `perf.yml`) runs `bash scripts/playwright-install-deps.sh <browsers>`
  (never under `sudo`: the script calls `sudo` itself for apt) with
  `timeout-minutes: 29`. The script:
  - makes up to 4 attempts. Each runs `sudo apt-get update` (a fresh package
    index, in case the mirror moved on) and then `playwright install-deps`,
    both bounded together with `timeout -k 30s 4m` (ESCSUITE-552);
  - after a failed attempt, kills what is left of that attempt's process group
    (`timeout` returns as soon as its child dies, so an `apt-get` or `dpkg`
    under `sudo` that outlived its SIGTERM would otherwise keep apt's lock into
    the retry), runs `dpkg --configure -a` (bounded to 60 s with
    `timeout -k 10s 50s`), then waits 60, 120 and 240 s before attempts 2, 3
    and 4: about 10 minutes of retrying, to ride out a short apt mirror outage
    (ESCSUITE-583);
  - when every attempt fails, prints an `::error` annotation titled
    "CI infrastructure (not a test failure)" and adds a "CI infrastructure
    failure (not a test failure)" block to the job summary, saying no test ran
    and to re-run the job once the mirror recovers, then exits 1.

  Worst case: 4 x (4 min + 30 s) + 7 min of waits + 3 x 60 s of `dpkg` =
  28 min, so the step's 29-minute cap never cuts off the last attempt. The job
  timeouts were raised to fit both install steps at their caps: `standalone`,
  `e2e` (each shard) and `perf` 45 min (from 30), `e2e-cross-browser` 55 (from
  40); the nightly's jobs have 60 and 75. History: before ESCSUITE-552 one attempt that hung
  on a slow mirror used up the whole 8-minute step and the retry never ran (two
  red `main` runs on 2026-12-03); before ESCSUITE-583 three attempts 20 s apart
  all failed during a mirror outage and turned PR e2e shards red.

  Limits: only a failure of all 4 attempts is labelled as infrastructure. An
  attempt that succeeds late, after earlier ones hung to their 4-minute bound,
  can leave an `e2e` shard little of its 45 minutes for tests (a shard's tests
  take up to about 12 minutes); if the job then hits its timeout, it shows as an
  ordinary job timeout, not as a CI infrastructure failure, though the step's
  `::warning` lines (one per failed attempt) show what happened.
  `scripts/playwright-install-deps-script.test.mjs` runs the script against
  fake `sudo`, `pnpm` and `sleep` (attempt order, waits, the hung-attempt bound,
  the failure annotation and summary); `scripts/playwright-install-deps-retry.test.mjs`
  reads the script's constants and fails if any install-deps step stops running
  the script, or a step or its job no longer has room for the worst case

**E2E retries and flaky tests** (ESCSUITE-352):
- In CI, `apps/e2e/playwright.config.ts` retries a failing test twice. A test that fails and then
  passes counts as passed and `ci-status` stays green, so an intermittent regression could pass
  silently. Two things now stop that:
  - **Zero retries where flakiness is the bug.** The `chromium-strict` project runs
    `tests/journeys/**/*.spec.ts`, the ARTIST soaks (`tests/escapeartist/*soak.spec.ts`) and
    `tests/regressions/**/*.spec.ts` with `retries: 0` (and `trace`/`video: 'retain-on-failure'`,
    since `on-first-retry` never fires without a retry); the `chromium` project ignores those
    paths, so every spec still runs exactly once.
    These specs exist to catch intermittent breakage (a pass-on-retry in a regression spec *is* the
    regression), so a first-attempt failure there fails the job. Everything else keeps `retries: 2`.
    The step runs `playwright test --shard=<n>/<total>` with no `--project` and no `--retries`, so
    every shard runs its share of both projects (and the responsive ones) and `chromium-strict`
    keeps zero retries; see **E2E shards** below.
  - **Every pass-on-retry is reported.** In CI the config adds the JSON reporter
    (`apps/e2e/playwright-results.json`, beside the html and list reporters). The `Report flaky
    tests` step (`if: always()`) runs `apps/e2e/scripts/report-flaky.mjs`, which writes every test
    Playwright marked `flaky` to the job summary and to a `::warning` annotation titled
    "Flaky e2e test" (spec file, line and test title), and saves the shard's list to `flaky.json`
    (with `shard: "<n>/<total>"`), uploaded as `e2e-flaky-shard-<n>` (7 days). The `e2e-report`
    job then merges the shards' lists (`report-flaky.mjs --merge`) into one `flaky.json`, uploaded
    as the **`e2e-flaky`** artifact (30 days): the same name, the same `flaky` and `annotated`
    arrays as before sharding, plus a `shards` field (`total`, `reported`, `missing`,
    `reportMissing`, and `unattributed` for a list from an unknown or repeated shard). If a shard uploaded no list, or its Playwright report was unreadable, the
    merged file says `reportMissing: true` and still lists what the other shards found. A clean
    run uploads an empty list, so a missing artifact means `e2e-report` did not run. Tests:
    `apps/e2e/scripts/report-flaky.test.mjs` (`pnpm test:scripts`).
- **Reading the flaky list from the last 7 days of `main`** (the steward does this every sweep).
  Run it from inside the repo checkout: `gh api` fills `{owner}/{repo}` from the current
  repository. `--paginate` matters: `main` can have well over 100 CI push runs in a week.

  ```bash
  since=$(date -u -d '7 days ago' +%Y-%m-%d)
  for run in $(gh api --paginate "repos/{owner}/{repo}/actions/workflows/ci.yml/runs?branch=main&event=push&created=>=$since&per_page=100" \
                 --jq '.workflow_runs[].id'); do
    url=$(gh api "repos/{owner}/{repo}/actions/runs/$run/artifacts?name=e2e-flaky" --jq '.artifacts[0].archive_download_url // empty')
    [ -n "$url" ] && gh api "$url" > "flaky-$run.zip" &&
      unzip -p "flaky-$run.zip" flaky.json | jq -c --arg run "$run" '.flaky[] + {run: $run}'
  done | jq -s 'group_by(.file + " › " + .title)
    | map({test: (.[0].file + " › " + .[0].title), runs: (map(.run) | unique | length)})
    | sort_by(-.runs)'
  ```

  `runs` counts distinct CI runs, not entries (one run can list a test once per project). Any
  test with `runs` above 1 is "flaky more than once" and gets a ticket. Runs from before
  ESCSUITE-541 carry an unsharded `e2e-flaky` of the same shape, so the recipe reads both. Without
  downloading, one run's annotations show the same thing, one shard at a time: `gh api
  repos/{owner}/{repo}/check-runs/<e2e (n/4) job id>/annotations --jq '.[] | select(.title ==
  "Flaky e2e test") | .message'` for each of the four shard jobs (GitHub caps annotations per
  step, so the artifact is the complete list).
- **Reported annotations** (ESCSUITE-450). Some behaviour should be counted, not failed on: a
  spec records it with `watchConsoleForAnnotation(page, testInfo, { contains, type })`
  (`apps/e2e/utils/consoleAnnotation.ts`), which turns each matching console line into a test
  annotation. `report-flaky.mjs` lists every test, passed or not, carrying an annotation whose type
  is in its `REPORTED_ANNOTATION_TYPES`: one `::notice` titled `e2e annotation: <type>` each, an
  "E2E reported annotations" table in the job summary (only when there are any), and an `annotated`
  array (`file`, `line`, `title`, `project`, `status`, `retry`, `type`, `description`) in the same
  `flaky.json`, so the `e2e-flaky` and `nightly-e2e-flaky` artifacts carry it with no workflow
  change. Today the one reported type is `reload-fired`: journey `01-record-edit-export` records
  ARTIST's `… stopped completing seeks; reloaded it from …` warning (ESCSUITE-412's fallback), which
  ESCSUITE-417 counts. To read it from the last 10 nightlies (scheduled runs, so not the CI
  recipe above, which filters on `event=push`), one line per run:

  ```bash
  for run in $(gh api "repos/{owner}/{repo}/actions/workflows/nightly.yml/runs?branch=main&event=schedule&per_page=10" \
                 --jq '.workflow_runs[].id'); do
    url=$(gh api "repos/{owner}/{repo}/actions/runs/$run/artifacts?name=nightly-e2e-flaky" --jq '.artifacts[0].archive_download_url // empty')
    if [ -z "$url" ]; then echo "{\"run\":\"$run\",\"artifact\":false}"; continue; fi
    gh api "$url" > "nightly-flaky-$run.zip" &&
      unzip -p "nightly-flaky-$run.zip" flaky.json | jq -c --arg run "$run" \
        '{run: $run, reportMissing: (.reportMissing // false), reloads: [(.annotated // [])[] | select(.type == "reload-fired") | .description]}'
  done
  ```

  `reloads: []` on a run means the reload did not fire in it. A run with no artifact, or whose
  `flaky.json` says `reportMissing: true`, proves nothing either way, so count those separately.
  For `main`'s CI runs, use the recipe above with this `jq` after `unzip`:
  `'(.annotated // [])[] | select(.type == "reload-fired") + {run: $run}'`.

**E2E shards** (ESCSUITE-541):
- **Why.** With one Playwright worker per runner (`workers: isCI ? 1 : undefined`), the 146-spec
  suite took 22–28 min in one job, and `main`'s CI 29–33 min. Merges wait for a fresh green, so
  that capped merges at about two an hour. Measured on run 46644048445 (2026-12-01): 4m46s before
  `e2e` started, 23m18s in "Run E2E tests", ~1m of setup, ~1m of `deploy`.
- **How.** `e2e` is a matrix, `shard: [1, 2, 3, 4]` with `fail-fast: false`, and each leg runs
  `playwright test --shard=<n>/<total>` (`E2E_SHARD`, total from `strategy.job-total`). Each leg
  keeps the full setup (install, browser cache, capped browser and apt installs) and still runs one
  worker, so a leg behaves like the old job on a quarter of the tests; `fullyParallel: true` lets
  Playwright split by test rather than by file (a `mode: 'serial'` file stays in one shard). The
  headless-artist Chromium tests are not an `apps/e2e` project, so only shard 1 runs them. The
  legs need no shared build artifact: like the old job they start the dev servers and only wait
  for `build` to pass. Target: about 6–7 min per leg, so `main`'s CI at about 13–14 min.
- **Gating.** The job key is still `e2e`. A `needs: e2e` waits for every leg, and `needs.e2e.result`
  is `success` only when every leg succeeded, so `ci-status` (unchanged, and still the only required
  check) fails on a failed, cancelled or timed-out shard, and `deploy` waits for all four.
- **Flaky list.** Each leg uploads `e2e-flaky-shard-<n>`; `e2e-report` (`needs: e2e`, `if:
  !cancelled() && needs.e2e.result != 'skipped'`, so failed shards are merged too) downloads them
  and uploads the merged `e2e-flaky` (see **E2E retries and flaky tests** above). It is not a
  `ci-status` need: a broken merge never holds a PR. Per-shard artifacts:
  `playwright-report-shard-<n>` (HTML, 30 days), `test-results-shard-<n>` (on failure, 7 days).
- **Changing the shard count.** Edit the matrix list and the workflow-level `E2E_SHARD_TOTAL`
  (what `e2e-report` merges) together; the job names follow. `scripts/ci-status-required-check.test.mjs`
  (`pnpm test:scripts`) checks they agree and pins the rest of this wiring.
- **Cost.** Four runners pay the ~1 min setup each: about 3 more runner-minutes per run for
  roughly 17 fewer wall-clock minutes. On `main` the four legs race to save the browser cache on
  a miss; one wins and the others log a harmless "unable to reserve cache" warning.

**Release** (`.github/workflows/release.yml`):
- A release is cut by adding a changeset and merging it to `main`. At the next nightly refresh, or when the owner runs the workflow by hand (**Release PR cadence** below), `changesets/action` (v2) pushes a `changeset-release/main` branch with the version bump and opens or updates the "Version Packages" PR itself (the org setting "Allow GitHub Actions to create and approve pull requests" is enabled for this repo). CI on that bot-authored PR runs on `pull_request` and is held as "action required" until someone approves it (ESCSUITE-547, see the top of this page). Relaxing the repository's fork-PR approval policy (now `first_time_contributors_new_to_github`) did not change this, so the hold is enforced at the organisation level (Organization → Settings → Actions → General → "Fork pull request workflows from outside collaborators"; org admin only). Approve the run under Actions ("Approve and run") or with `gh api -X POST repos/Bonham-Technologies/ESCAPESUITE/actions/runs/<run-id>/approve`. Merging the PR tags each changed package and creates a per-package GitHub Release carrying that version's changelog notes and no files (**Immutable releases** below); the offline builds are on the umbrella release.
- Releases are named after the tag (`<pkg>@<version>`) and their body is that version's entry from the package's `CHANGELOG.md`, written by the action itself. The two failure modes differ: if a versioned package has a `CHANGELOG.md` but no entry for the new version, the action throws (`Could not find changelog entry for …`) and fails the job loudly; if the `CHANGELOG.md` is missing entirely, the action silently skips that package's release — a tag and nothing else — and the run stays green: `mark-per-package-releases-not-latest` looks each release up by tag (`getReleaseByTag`, six attempts ten seconds apart, because a release published half a minute earlier is not always visible yet, ESCSUITE-83) and logs that it found nothing to mark. Until ESCSUITE-585 an attach job turned that case red, because the missing release also meant a missing build; with no files on per-package releases, nothing is lost but the release notes.
- **Immutable releases** (ESCSUITE-585). The repository has GitHub's immutable releases turned on, so a release takes no new assets once it is published (an upload answers 422), and its tag likely cannot be reused even after the release is deleted, so a broken release is fixed by publishing a new version. `changesets/action` publishes each per-package release in one call, so those releases carry only their notes: no build, SBOM, `SHA256SUMS.txt` or attestation. The workflow's former attach job, which uploaded those files afterwards, made release runs fail and was removed. The umbrella `v<version>` release from `standalone-release.yml` carries every build, SBOM, checksum and attestation, because its single `gh release create` uploads all of them before the release is published. Tests: `scripts/release-immutable.test.mjs`.
- **Release PR cadence** (ESCSUITE-575). `release.yml` runs on three triggers, its `release` job on `main` only (`if: github.ref == 'refs/heads/main'`, as a manual run can name any branch):
  - **Nightly at 09:00 UTC (`schedule`) and on demand (`workflow_dispatch`): refresh.** `changesets/action` runs as before: with changesets on `main` it opens or updates the Version Packages PR, one push to `changeset-release/main` a day at most, so one CI run to approve. It used to run on every push to `main`, re-pushing the PR after each merge, and each push needed its own "Approve and run", so the PR rarely reached a green `ci-status`.
  - **Push to `main`: publish only the release PR's merge.** First `node scripts/release-untagged.mjs` lists every workspace package (`pnpm-workspace.yaml`'s `apps/*`, `packages/*`, `services/*`; never the root package) whose version has no `<name>@<version>` tag, local (the checkout has `fetch-depth: 0`, so every tag) or on `origin`. It counts only what `changeset git-tag` tags, reading `.changeset/config.json` at run time: never a package in `ignore` (`@escapesuite/e2e`), a private one only while `privatePackages.tag` is true, never one without a version. None untagged: an ordinary merge; the pnpm and Node setup, the install and the action are skipped (the check runs on the runner's own Node first, because setup-node's pnpm cache post-step fails when no install created the store) and the PR is left alone. Some untagged: the release PR has merged. Any leftover changesets (the `.changeset/*.md` and `.changeset/pre/*.md` files `@changesets/read` lists: ones "Update branch" pulled into the PR after its last refresh; never `README.md` or `config.json`) are moved to `$RUNNER_TEMP` in that run's checkout only, so the action finds no changesets and takes its publish path as before (tags, per-package GitHub Releases, `published` for the jobs after it). The leftovers stay in the repository and go into the next refresh.
  - **A refresh that would strand a version fails.** If a scheduled or manual run finds an untagged version and leftover changesets together (the push run that should have published failed or was replaced in the concurrency queue), the check step fails with an error annotation instead of versioning past a version that would then never be tagged. Re-run the failed Release run for the last push to `main` (or merge anything to `main`); that push run publishes, and the next refresh goes ahead. Without leftovers, the action publishes there itself.
  - **Releasing on demand** (within a day of deciding to): Actions → Release → Run workflow (branch `main`). The run refreshes the PR at once; approve the waiting CI run on `changeset-release/main` ("Approve and run", or `gh api -X POST repos/Bonham-Technologies/ESCAPESUITE/actions/runs/<run-id>/approve`), and once `ci-status` is green, merge the PR. If `main` moved on and the PR needs "Update branch" (the ruleset's `ci-status` is strict), approve that push's run too if GitHub holds it, or run the workflow again to rebuild the PR from `main`. The merge's push run publishes. Without a manual run, the nightly refresh has the PR ready to approve each morning.
  - Tests: `scripts/release-untagged.test.mjs` (the script, including the `changeset git-tag` filter and that the ignored e2e package never counts) and `scripts/release-trigger.test.mjs` (the triggers, the `main` guard and the action's `if:`), both in `pnpm test:scripts`.
- **Root `CHANGELOG.md` roll-up** (ESCSUITE-542). The action's version script is `pnpm changeset:version` = `node scripts/release-umbrella-bump.mjs && changeset version && node scripts/changelog-rollup.mjs` (the first step is **Every release cuts an umbrella release** below), so the Version Packages PR also moves every line under `## Unreleased` and every `changelog.d/<KEY>.md` fragment's line (ticket-number order) under a new `## <version> - <YYYY-MM-DD>` heading, leaves `## Unreleased` empty and deletes those fragments. The version is the umbrella release's (the higher of the craft and artist versions, as `standalone-release.yml` uses); the date is the run's, in UTC. It does nothing when there is nothing to roll, or when that version already has a heading. Since ESCSUITE-595 every release moves the umbrella version, so the second case is only a guard. A PR's only path to the root changelog is its own `changelog.d/<KEY>.md` (`CONTRIBUTING.md`); tests in `scripts/changelog-rollup.test.mjs`.
- `changeset:publish` must stay `changeset git-tag`: the action discovers what to release solely from the `CHANGESETS_OUTPUT` NDJSON events that command writes, so swapping in a different publish script would leave the job green while creating no tags and no releases.
- `standalone-release.yml` additionally creates an umbrella `v<highest app version>` release — the
  higher of the `apps/craft` and `apps/artist` package versions — carrying the same standalone HTML
  and kit tarball assets. It is the higher of the two rather than ESCAPECRAFT's because an
  artist-only bump would otherwise reuse the existing tag, cut no release, and leave `latest`
  pointing at the previous ESCAPEARTIST build. The HTML assets are named for their own app
  (`ESCAPECRAFT-<craft version>.html`, `ESCAPEARTIST-<artist version>.html`, matching the
  per-package tags `release.yml` publishes); the kit tarball carries the umbrella version.
  It is the only release with files: the per-package releases carry notes only (**Immutable
  releases** above).
- **Every release cuts an umbrella release** (ESCSUITE-595). Because the umbrella release is named
  after the higher app version and skipped when that version already has one, a release that
  moved neither app (a kit- or plan-only one) used to put the kit tarball on no release until the
  next app release. `scripts/release-umbrella-bump.mjs`, the first step of `pnpm
  changeset:version`, now reads the pending release plan (`changeset status --output`, so linked
  versions and dependents count exactly as `changeset version` applies them). When something is
  released but the higher of the craft and artist versions would not rise, it writes
  `.changeset/umbrella-release.md`: a `patch` for `@escapesuite/artist` whose changelog line reads
  "No changes to ESCAPEARTIST; re-released alongside the headless render kit." (or ESCAPEPLAN).
  `changeset version` consumes it in the same run, so it is never committed. ESCAPEARTIST's
  version, and its per-package release, therefore move without a change to ESCAPEARTIST itself;
  the kit's and every other package's versions are unchanged. A shared-only release needs
  nothing added, as changesets already releases plan, craft and artist, which depend on shared.
  Nothing changes in `standalone-release.yml`: the new `v<version>` is cut, verified (checksums,
  attestations, rebuild from the tag) and marked latest as for any app release. The script does
  nothing with no changesets or in pre mode, and fails the version step if the added changeset
  still would not move the umbrella version. It needs git and a local `main` (as `changeset
  status` compares against the base branch), which the release job's checkout provides. Tests:
  `scripts/release-umbrella-bump.test.mjs` (the decision, and the script plus the real
  `changeset version` on fixture repositories).
- **GitHub's `/releases/latest` is reserved for the umbrella release** (ESCSUITE-195). Before this
  ticket, both this workflow's `gh release create` and `changesets/action`'s per-package ones let
  GitHub pick "latest" by creation time, so a kit-, shared- or plan-only publish (which cut no
  umbrella release before ESCSUITE-595) could leave `/releases/latest` pointing at a release with no
  offline build attached at all, for as long as it took the next craft/artist bump to land. Fixed
  two ways: a `mark-per-package-releases-not-latest` job in `release.yml` runs right after
  `changesets/action` and sets `make_latest: false` on every release that publish just created
  (craft, artist, shared, plan, headless-artist — whichever changesets bumped), via
  `updateRelease` rather than an option on the action itself, since `create-github-releases` has
  none; and this workflow's `gh release create` always passes `--latest`, with the skip path (the
  umbrella tag already exists, such as a re-run or an ordinary merge after the release) now running
  `gh release edit "v${VERSION}" --latest` before exiting, so it re-asserts the
  umbrella as latest rather than leaving it be. `make_latest: false` only moves the pointer off a
  release that is *becoming* not-latest, so it does nothing when the release it is marking is
  already GitHub's "latest" (observed 2026-10-04: `/releases/latest` named a shared-only release
  for ~25 minutes after the not-latest job succeeded) — `mark-per-package-releases-not-latest`
  therefore marks the current umbrella `vX.Y.Z` release latest itself, right after the
  per-package marking, so the pointer is never on a per-package release for longer than that job
  takes (ESCSUITE-218); `standalone-release.yml`'s own `--latest` above repeats it as the second
  line of defence.

**Standalone Release** (`.github/workflows/standalone-release.yml`):
- Runs after CI succeeds on a push to `main` or `dev` in this repository. The `prepare` job's `if:`
  requires the CI run's event to be `push` and its head repository to be this one, because
  `workflow_run`'s `branches:` filter matches only the head branch's name, so a fork's PR from a
  branch called `main` would otherwise qualify. A pull request's CI run therefore gets no preview
  build here (ESCSUITE-561), and `comment-pr` does not run.
- Builds ESCAPECRAFT and ESCAPEARTIST in standalone mode (`VITE_BUILD_MODE=standalone`)
- Also downloads the `headless-artist-kit` artifact from the same CI run and renames the
  tarball to `escapesuite-headless-artist-<VERSION>.tgz` (VERSION here is the umbrella release's
  own version — the higher of the craft and artist versions — not the kit package's own
  independent version)
- On `main`, creates a GitHub Release and attaches the single-file HTML builds — each named
  for its own app's version — and the headless-artist kit tarball directly to it
- No cloud storage step and no license injection — the downloads are plain HTML files (and one
  npm tarball), ready to run
- Alongside each versioned HTML build, also attaches `ESCAPECRAFT-latest.html` /
  `ESCAPEARTIST-latest.html` — the same build, under a name that never changes — so
  `.../releases/latest/download/ESCAPECRAFT-latest.html` is a stable URL across every release.
  ESCAPEPLAN's `apps/plan/src/lib/launch.ts` (`CRAFT_OFFLINE_BUILD_URL` /
  `ARTIST_OFFLINE_BUILD_URL`) points its per-app "Download ESCAPECRAFT" / "Download ESCAPEARTIST"
  CTAs at exactly those two URLs — which the `--latest` / `make_latest: false` split above keeps
  pinned to this release's own build — rather than GitHub's bare `/releases/latest` listing page,
  which is kept as the hero's secondary "All downloads" link instead (ESCSUITE-195).
- **Offline docs** (ESCSUITE-588). `pnpm build:standalone` also writes the user docs as one HTML
  file, `apps/plan/dist-docs/docs.html`, which CI's `standalone` job uploads in the
  `standalone-builds` artifact. `prepare` copies it to `ESCAPESUITE-docs-<version>.html` (the
  umbrella version, like the kit) and `ESCAPESUITE-docs-latest.html`, and `release` stages and
  publishes both, so they are in `SHA256SUMS.txt` and attested. It has no SBOM: it holds no code
  (`script-src 'none'`), and `scripts/verify-release-assets.sh` asks none of an
  `ESCAPESUITE-docs-*.html` file. `scripts/compare-builds.mjs` rebuilds it with the two apps.
  Tests: `scripts/offline-docs.test.mjs`.
- **Checksums and build provenance** (ESCSUITE-401). The `release` job's "Decide" step runs the
  stale-commit and already-exists guards and outputs `publish`; only when it is `true` does the
  job stage every asset in `release-assets/`, write `SHA256SUMS.txt` over all of them (the
  `-latest.html` aliases included), attest them all with
  `actions/attest-build-provenance` (locked to a commit in `actions.lock`; `subject-path: release-assets/*`, so
  `SHA256SUMS.txt` is attested too), copies that attestation's Sigstore bundle (the step's
  `bundle-path` output, through `env:`) to `ESCAPESUITE-v<version>.intoto.jsonl` outside
  `release-assets/`, so it is neither in `SHA256SUMS.txt` nor attested itself (ESCSUITE-563),
  then `gh release create` with those files, the bundle included, and a notes line
  pointing at `docs/VERIFY.md`. Immutable releases take no later upload, so the bundle goes in
  that one call. Only that job has `id-token: write` and `attestations: write`,
  and it never runs for a pull request. The `verify-release` job (needs `release`, runs only when
  it output `created=true`) checks out the commit and runs `scripts/verify-release-assets.sh`,
  which downloads the published release (retrying while GitHub catches up), fails unless
  `SHA256SUMS.txt` lists exactly the other assets but the bundle, runs `sha256sum -c`, and runs
  `gh attestation verify --signer-workflow .../standalone-release.yml` on every asset but the
  bundle, then again with `--bundle` against it. The job passes `--require-bundle`, so a
  release with no `.intoto.jsonl`, or more than one, fails; without that flag (users, older
  tags) a missing bundle still passes.
  It then checks out the release's tag into `rebuild/`, runs `pnpm install --frozen-lockfile` and
  `pnpm build:standalone` there (Node 24, no pnpm cache), downloads the release's
  `SHA256SUMS.txt` and runs `node scripts/compare-builds.mjs --sums ... rebuild`, so a release
  whose offline files do not rebuild byte for byte from its tag turns the job red (ESCSUITE-509).
  The per-package releases from `release.yml` carry no files, so they have no sums, attestations
  or verify step (ESCSUITE-585). Tests: `scripts/verify-release-assets.test.mjs`
  (the script, against a fake `gh`) and `scripts/release-verification.test.mjs` (the workflow
  wiring), both in `pnpm test:scripts`. Releases up to v2.18.27 predate this and carry neither.
- **SBOMs** (ESCSUITE-430). Every build ships with an SPDX 2.3 SBOM, `<build name>.spdx.json`,
  written by `scripts/generate-sbom.mjs` from `pnpm --filter <pkg> list --prod --depth Infinity`:
  the production dependency tree only, workspace packages included, no dev dependencies.
  Optional dependencies, which pnpm lists under a separate `optionalDependencies` key at every
  level, are walked too and recorded as `OPTIONAL_DEPENDENCY_OF`. The kit's SBOM covers
  `@escapesuite/headless-artist` (Playwright, plus the optional `@aws-sdk/client-s3` tree a plain
  `npm install` of the kit pulls in) and `@escapesuite/artist`, because its `headless.html`
  inlines the ARTIST render bundle. In `standalone-release.yml` the `prepare` job
  generates them (pnpm setup and `pnpm install --frozen-lockfile --ignore-scripts`, only for a
  push to `main`, so no pull request's code runs there) into the `standalone-release` artifact;
  the `release` job stages them in `release-assets/` (so `SHA256SUMS.txt` and the provenance
  attestation cover them), attests each with `actions/attest-sbom` (locked to a commit in `actions.lock`;
  `subject-path` the versioned build, `sbom-path` its SBOM) and attaches them. The release
  notes mention the SBOM. `scripts/verify-release-assets.sh` then requires every build
  but a `-latest.html` alias to have its `.spdx.json`, every `.spdx.json` to name a build, and
  `gh attestation verify --predicate-type https://spdx.dev/Document/v2.3` to pass for every
  build. Tests: `scripts/generate-sbom.test.mjs` (the document, and the real workspace's craft
  and kit trees) plus the two test files above. `docs/VERIFY.md` step 4 is the user's side.

**Dependabot** (`.github/dependabot.yml`):
- Dependabot PRs run every job except `deploy`, browser suites included: `e2e`, `kit-docker`
  and both E2E halves of `standalone` (ESCSUITE-337). Autopilot merges a patch/minor bump on a
  green `ci-status`, and #913 (`@axe-core/playwright`) once merged green without a browser run
  and turned main's e2e red. `deploy` alone stays skipped, because Dependabot PRs get no
  `VERCEL_TOKEN`.
- A bump of `@playwright/test` or `playwright` also runs the accessibility suite in Firefox and
  WebKit in `e2e-cross-browser` (ESCSUITE-478), since a new Playwright brings new builds of both.
- Weekly updates for all apps
- Grouped PRs: React, testing, linting
- GitHub Actions version updates: every action is locked to a commit in
  `.github/workflows/actions.lock`, written by `gh actions-lock` (BORG-198), and named by its
  version tag in the workflow; Dependabot's bump regenerates the matching lockfile entry in the
  same PR. A full commit SHA in `uses:` still counts as pinned. `scripts/actions-lock.mjs` is the
  rule the workflow tests apply

**Workflow hardening** (ESCSUITE-476, the open-source checklist's GA items):
- **Permissions.** Every workflow declares read-only workflow-level permissions: `scorecard.yml` `{}`, every
  other one `contents: read`. A job that needs more widens its own
  block: `ci.yml`'s `deploy` (`pull-requests: write`, the preview-URL comment),
  `standalone-release.yml`'s `prepare` (`actions: read`), `comment-pr` and `release`, and
  `release.yml`'s `mark-per-package-releases-not-latest` (`contents: write`) and, since
  ESCSUITE-562, its `release` (`contents: write` and `pull-requests: write` for the changesets step).
  `scripts/oss-workflow-hardening.test.mjs` fails on any workflow-level write.
- **Pinned actions.** Every `uses:` outside this repository names a version tag that
  `.github/workflows/actions.lock` locks to a commit (BORG-198, see **Dependabot** above), or a
  full commit SHA with a `# vX.Y.Z` comment, and an action has the same pin in every workflow.
  Today every one is a locked tag; Scorecard's Pinned-Dependencies check reads only the `uses:`
  line, so it counts most of them as unpinned. Why they stay tags for now, and the list:
  [`scorecard.md`'s Pinned dependencies](scorecard.md#pinned-dependencies) (follow-up
  ESCSUITE-645).
- **Secrets on pull requests.** In `ci.yml` only `deploy` reads secrets (`VERCEL_TOKEN`, and the
  optional `VERCEL_AUTOMATION_BYPASS_SECRET` for the live CSP check, ESCSUITE-550). It runs
  behind the `production` (push to `main`) or `preview` Environment, and only for a push or
  for a PR whose head branch is in this repository; a fork's PR skips it (it used to run
  and fail on an empty token).
- **Event text in scripts.** No `run:` script or `github-script` in `ci.yml` or
  `standalone-release.yml` expands event payload text or a step or job output with `${{ }}`;
  those reach the script through `env:`. `standalone-release.yml`'s `prepare` reads the app
  versions from the triggering commit's `package.json` files, which a PR controls, and stops
  unless each is a plain version (`X.Y.Z` or `X.Y.Z-pre`). Its `release` job also requires the CI run's event to be `push` (ESCSUITE-476), so a CI run on any other event never publishes, whatever events `ci.yml` runs on.
- **Checking out the triggering commit** (ESCSUITE-561). In `standalone-release.yml`, `prepare`
  runs only for a CI run on a `push` whose head repository is this one. Its first step repeats
  that check, then outputs the commit SHA, which `prepare`'s and `verify-release`'s checkouts use
  as their `ref` (`steps.commit.outputs.sha`, `needs.prepare.outputs.sha`). OpenSSF Scorecard's
  Dangerous-Workflow check flags any checkout whose `ref` names `github.event.workflow_run` or
  `github.event.pull_request` text, whatever the job's `if:` says, so no checkout names it.
- **Tests.** `scripts/oss-workflow-hardening.test.mjs` (in `pnpm test:scripts`) checks all of the
  above (the checkout guard included), plus `CODEOWNERS` covering `/.claude/` and the PR template's plain
  `Ticket: ESCSUITE-N` line.

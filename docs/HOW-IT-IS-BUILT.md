# How this is built

Most of ESCAPE Suite's code and tests are written by AI coding agents (Claude Code), working
under written rules, with one maintainer who decides what the product is and what ships. This
page says who decides what, what the agents do, which checks a change has to pass before it
reaches `main`, and what those checks miss. The rules themselves are public, in the
[`.claude/`](../.claude/) folder; this page is the plain-language version. Bonham Technologies
writes up the method in its [Field Guides](https://bonham.tech/field-guides/); this page is the
evidence from one product.

## Who decides what

- **The maintainer** sets the direction: what the product is for, what is in scope, its brand,
  and any wording with legal or privacy weight. A question like that is filed as a decision
  with options and a recommendation, and nothing is built until the maintainer answers it.
- **The agents** decide the rest, inside the rules: which bug or gap to fix next, how to fix
  it, and whether a routine change is ready. They merge routine changes themselves once every
  gate below has passed.
- **The rules** that decide what may merge without the maintainer, and the agents' own
  permissions, change only with the maintainer's merge.

## What the agents do

- **Steward.** Sweeps the product on a schedule for bugs, gaps, accessibility, performance and
  docs, scans the dependencies for known vulnerabilities and the history for leaked secrets,
  and files what it finds as tickets. It writes no code.
- **Builder.** Takes ready tickets one at a time, writes a failing test first for a code
  change, makes the smallest change that meets the ticket, runs the full test suite and opens
  a pull request that lists each acceptance criterion and how it was checked.
- **Reviewer.** A separate agent that reads the builder's diff against the ticket, not the
  builder's reasoning, and fixes or blocks what is wrong.
- **QC.** A further check, on a different model, for the riskier changes: anything in the
  maintainer-merge categories below, security headers, CI and build config, and large diffs.
  Before work starts on a change that needs the maintainer's merge, a security, CI or build
  change, or a multi-part feature, its plan goes to a critic on a model other than the one
  that wrote it.
- **Dependabot triage.** Reads each dependency update's release notes, aligns every other
  place the same package is pinned, and merges routine updates once CI passes; major versions
  also go through the reviewer and QC.
- **Scout.** Researches what users need and what new capabilities exist, and files feature
  proposals as decisions for the maintainer. It builds nothing.

## The gates a change passes

- **A failing test first.** A code change starts with a test that fails for the reason the
  ticket gives. A bug users can see in the browser also needs an end-to-end test that fails
  before the fix.
- **CI, with one required check.** Every pull request runs the
  [CI pipeline](reference/ci-cd-pipeline.md): lint with no warnings allowed, type checks, unit
  tests with coverage, production builds, the offline single-file builds and their end-to-end
  tests, the full end-to-end suite in Chromium, the end-to-end specs the pull request adds or
  changes in Firefox and WebKit as well, and, for pull requests from the project's own
  branches, a deployment whose served security headers are checked. A summary job, `ci-status`, is the one required check, and `main`'s branch rules
  refuse a merge without it.
- **Tested against what it merges into.** A pull request merges only when `ci-status` passed
  on its latest commit and that commit is up to date with `main`.
- **Coverage floors.** Every app and library package has line and branch coverage floors, and
  CI fails when coverage drops below one. Floors only go up
  ([coverage policy](reference/coverage-policy.md)).
- **Review.** The builder's pull requests go to the reviewer before they merge, and the
  riskier ones to QC as well. A pull request the reviewer or QC still has a concern about
  waits for the maintainer.
- **The nightly run.** A [nightly run](../.github/workflows/nightly.yml) on `main` adds what
  is too slow for every pull request: the full end-to-end suite in Chromium, Firefox and
  WebKit, and longer randomised tests. A red nightly counts as a red `main`.
- **`main` stays green.** Every builder, Dependabot and steward run starts by checking `main`. If an agent's merge
  turned it red, the agent reverts that pull request (a revert needs green CI, no review) and
  reopens the ticket with the failure. If `main` is red for any other reason, the agent files a
  top-priority ticket and merges nothing else in that run.

## What always waits for the maintainer

An agent can prepare these changes but never merges them on its own. They wait for the
maintainer's own merge, whatever else has passed:

- anything that spends money; licence or legal terms; secrets, CI secrets and token
  permissions;
- deleting data, backfills, migrations that do more than add, and any change that needs a
  manual step before or after it merges;
- publishing a release, deploying to production, DNS, `main`'s branch rules, and weakening
  `ci-status`;
- removing anything users can see or rely on, and breaking changes to an API, an export or a
  file format;
- the rules that decide what merges without the maintainer, and the agents' permissions;
- anything the reviewer or QC raises and cannot resolve, and anything that goes past the
  scope the maintainer approved.

These need the maintainer's decision first, either a merge or an approval of the exact scope
before the work starts: privacy wording, brand changes, new capabilities outside the
product's scope, changes to CI workflows that are not locked down, and changes to the agents'
other rules.

Pull requests from outside contributors are the maintainer's alone: an agent never merges,
labels or comments on one.

## The numbers

<!-- how-it-is-built:figures:start -->
<!-- Generated by scripts/how-it-is-built.mjs from git history; do not edit by hand. -->
As of commit [`ec83b3a`](https://github.com/Bonham-Technologies/ESCAPESUITE/commit/ec83b3a5aa0f0fcdf9c9640ded3e83b9f912dcc4) on `main` (2026-12-15), counted along `main`'s history since its first commit (2026-01-09):

| Figure | Value |
|---|---|
| Pull requests merged into `main` | 1127 |
| of which, release pull requests opened by the release workflow | 253 |
| of which, dependency updates opened by Dependabot | 175 |
| of which, the merged commit carries a `Co-authored-by: Claude` trailer | 577 |
| Reverts on `main` | 4 (0.4 per hundred pull requests) |
| Test files | 717: 489 unit, component and property, 184 end-to-end, 44 script |
| Lowest coverage floor across packages | 99% of lines, 93% of branches |
<!-- how-it-is-built:figures:end -->

How each figure is counted, all along `main`'s first-parent history up to the commit named
above:

- **Pull requests** are commits on `main` whose subject ends with the pull request's number
  (squash merges) or starts "Merge pull request" (older merge commits). The count includes the
  automated release pull requests and Dependabot's dependency updates, shown on their own rows.
- **The `Co-authored-by: Claude` row** counts pull requests whose merged commit says so in its
  own message. It is a lower bound for agent-written work, not proof of authorship: older merge
  commits carry no trailer.
- **Reverts** are all commits on `main` whose subject starts with "Revert", whoever made them.
- **Test files** counts files, not the tests inside them.
- **Coverage floors** are read from each package's test config at that commit.

## What the gates don't catch

- **Bad changes still merge.** The reverts row counts the ones that had to come out again.
  Some of them passed every pull-request check and broke the nightly run in Firefox or
  WebKit the next day. A pull request runs the full end-to-end suite only in Chromium, and in
  Firefox and WebKit only the specs it adds or changes, so a break in another browser can still
  reach `main` before the nightly run finds it.
- **Coverage is not correctness.** A floor proves which lines ran under test, not that the
  tests check the right thing.
- **The reviewers are models too.** The reviewer and QC can miss what the builder missed, and
  they read the diff, not the running product.
- **The maintainer does not read every routine change before it merges.** Routine changes
  merge on the gates above; the maintainer reads the summaries and decides what is listed under
  "What always waits for the maintainer".
- **Tests run in headless browsers on Linux CI machines.** Real cameras, microphones, screen
  pickers and Safari on macOS are not covered there; [Known
  limitations](https://escapesuite.tech/limitations) lists the gaps users meet.
- **The secret scan reports, it does not block.** It runs on every pull request, but a finding
  does not fail `ci-status`.
- **These numbers are a snapshot.** They are true as of the commit named in the table, not
  live.

## Refreshing the numbers

In a clone with the full history (not a shallow one), run:

```bash
node scripts/how-it-is-built.mjs --write   # rebuild the table at the branch's base on main
node scripts/how-it-is-built.mjs --check   # confirm the table matches the commit it names
```

`--write` only stamps a commit that is already on `main`. `pnpm test:scripts` rebuilds the
table from the commit it names whenever the full history is present. CI checks out only the
latest commit, so there it checks the page's form, links and wording but not the counts.

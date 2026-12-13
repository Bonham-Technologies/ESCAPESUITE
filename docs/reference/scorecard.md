# OpenSSF Scorecard

[OpenSSF Scorecard](https://github.com/ossf/scorecard) checks a repository's supply-chain
practices (branch rules, pinned dependencies, token permissions, signed releases and so on)
and scores each check from 0 to 10. It gives an outside reader an independent view of the
hardening this repository already has: read-only workflow permissions, SHA-pinned actions,
the tag ruleset, CodeQL, SBOMs and build-provenance attestations (ESCSUITE-514).

- Badge: the README's "OpenSSF Scorecard" badge, served by `api.scorecard.dev`.
- Full results, per check, with the reasons: the
  [public viewer](https://scorecard.dev/viewer/?uri=github.com/Bonham-Technologies/ESCAPESUITE)
  or `curl -s https://api.scorecard.dev/projects/github.com/Bonham-Technologies/ESCAPESUITE`.

## The workflow

`.github/workflows/scorecard.yml` runs `ossf/scorecard-action` (locked to a commit in
`actions.lock`, like every action here) every Monday at 06:27 UTC, so time-based checks such as Maintained stay
current, and on every push to `main`. It publishes the results to `api.scorecard.dev`, which
is what updates the badge and the viewer, and keeps the SARIF file as a run artifact for five
days. It is not part of `ci-status` and never gates a merge.

Publishing signs the results with the job's OIDC token, and the Scorecard API rejects results
from a workflow that breaks its
[workflow restrictions](https://github.com/ossf/scorecard-action#workflow-restrictions). So:

| Rule | How `scorecard.yml` keeps it |
|---|---|
| No workflow-level write permissions | `permissions: {}` at the top; the job grants only `contents: read` and `id-token: write` |
| Only the Scorecard job holds `id-token: write` | It is the workflow's only job |
| No workflow- or job-level `env` or `defaults`, no containers or services | None are set |
| A GitHub-hosted Ubuntu runner | `runs-on: ubuntu-latest` |
| Only approved actions in the job | `actions/checkout`, `ossf/scorecard-action`, `actions/upload-artifact`; no `run:` steps |
| The default branch only | The job's `if:` compares the ref with the default branch |

`fail_on_publish_error: true` turns a rejection into a failed run instead of a warning; an API
outage still only warns. The workflow also sets `cache-mode: none`, as Scorecard's own example
does, since it needs no cache.

The results are not uploaded to GitHub code scanning, so the job needs no
`security-events: write`. Adding that upload later means one more approved action
(`github/codeql-action/upload-sarif`, SHA-pinned) and that one permission.

`scripts/oss-workflow-hardening.test.mjs` (`pnpm test:scripts`) checks every rule in the
table, the weekly and `main` triggers and `publish_results: true`. It also keeps an explicit
list of the jobs, in any workflow, allowed `id-token: write`: the two release jobs that sign
attestations and Scorecard's analysis job. Any other job, or any workflow-level grant, fails it.

## Scores

First published run: 2026-12-07, scoring commit `cbc2f6e` (the merge that added the
workflow). Aggregate **6.0 / 10**. Read from `api.securityscorecards.dev`; the viewer shows
the current run, which will move as the follow-ups land.

| Check | Score | Note |
|---|---|---|
| Binary-Artifacts | 10 | |
| CI-Tests | 10 | |
| Dependency-Update-Tool | 10 | Dependabot |
| Fuzzing | 10 | fast-check property tests are recognised |
| License | 10 | Apache-2.0 |
| Maintained | 10 | |
| SAST | 10 | CodeQL |
| Security-Policy | 10 | `SECURITY.md` |
| Vulnerabilities | 10 | |
| Pinned-Dependencies | 9 | |
| Branch-Protection | 4 | `main` requires PRs, an up-to-date `ci-status` and blocks force pushes and deletion; the rest asks for approving reviewers, which one maintainer can't give (see below) |
| Contributors | 3 | by nature (see below) |
| Signed-Releases | 2 | ESCSUITE-563 |
| Code-Review | 0 | by nature (see below) |
| CII-Best-Practices | 0 | by nature (see below); no Best Practices badge yet |
| Dangerous-Workflow | 0 | `standalone-release.yml` checked out the `workflow_run` head. Fixed by ESCSUITE-561; pending re-score after ESCSUITE-561 merges (expected 10) |
| Token-Permissions | 0 | `release.yml` granted `contents: write` at the workflow level (the 2026-12-12 run's only top-level warning, `release.yml:19`). ESCSUITE-562 moved it onto the `release` job; pending re-score after it merges. Three jobs keep a job-level write that Scorecard warns on but does not score: `release.yml`'s `release` (the changesets step opens the Version Packages PR and pushes tags) and `mark-per-package-releases-not-latest` (sets `make_latest=false` on the releases it published), and `standalone-release.yml`'s `release` (`contents`, `id-token` and `attestations: write`: creates the umbrella release and signs its attestations). Three more jobs keep a job-level write outside `contents`: `ci.yml`'s `deploy` (`pull-requests: write`, the preview-URL comment), `standalone-release.yml`'s `comment-pr` (`pull-requests: write`, the PR build comment; unreachable since ESCSUITE-561) and `scorecard.yml`'s `analysis` (`id-token: write`, signs the results it publishes). `scripts/oss-workflow-hardening.test.mjs` fails on any workflow-level write |
| Packaging | n/a | no published package Scorecard recognises |

Each check that can be fixed and scores under 7 gets its own ticket rather than a change to
this workflow: ESCSUITE-561, ESCSUITE-562 and ESCSUITE-563.

### Checks a one-maintainer project scores low on by nature

Some checks measure the size of the team, or need outside services, more than how safely the
code is built, and tend to stay low for a project with one maintainer:

- **Contributors** wants recent commits from people at three or more organisations.
- **Code-Review** wants each recent change approved by a second person, or merged by someone
  other than its author. Reviews by bots, AI reviewers included, don't count.
- **CII-Best-Practices** reads the project's OpenSSF Best Practices badge, which is
  self-certified by hand at bestpractices.dev; a "passing" badge scores 5, and the gold
  badge (10) needs more than one developer.
- **Fuzzing** looks for OSS-Fuzz or ClusterFuzzLite, which a browser-only media app is unlikely
  to join, or for fuzz and property-based tests it recognises. For JavaScript and TypeScript
  that includes fast-check, which ARTIST's timeline property tests use, so this one may score
  higher than the others.

Read a low score on these as a fact about the project's size, not as a gap in its hardening.

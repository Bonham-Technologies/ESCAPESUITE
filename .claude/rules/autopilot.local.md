# Autopilot: local rules for this repository

This file belongs to this repository. `bin/vendor-claude-setup` in bonham-ops created it
once and never changes it, so rules here survive every refresh of the vendored policy.
It loads in every session, like `.claude/rules/autopilot.md`.

Where this file conflicts with the autopilot policy (`.claude/rules/autopilot.md` and the
role files in `.claude/autopilot/`), this file wins, except for the hard rules
(**Always**) and the `ap-owner-merge` criteria, which it can only make stricter.

Put each rule under a heading that names the policy section it changes, such as
`## Ticket classes`, `## Steward` or `## Builder, step 2`, and say whether it adds to
that section or replaces part of it. A rule that applies only to one role is still read
by every role, so name the role.

## Steward: regression specs and flaky e2e tests

The steward role only. Adds two items to the steward's filing rules, before "Score each
dimension 1–5". Moved here from the vendored policy, where ESCAPESUITE #933 and #943
added them.

- **Regression specs.** List bug tickets closed since the last sweep whose symptom is
  visible in the UI but which landed no `apps/e2e/tests/regressions/<KEY>.spec.ts`, and
  file a P2 `ap-auto` ticket for each one to add it.
- **Flaky e2e tests.** Read the `e2e-flaky` lists from the last 7 days of `main` runs (recipe in
  `docs/reference/ci-cd-pipeline.md`) and file a ticket for any test flaky more than once.

## Builder, step 2: a Playwright test for UI bugs

The builder role only. Adds to step 2 ("Write a failing test first"). Moved here from the
vendored policy, where ESCAPESUITE #933 added it.

**A bug whose symptom shows in the UI** (playback, preview, waveform, timeline
editing, save/load, export) also needs a Playwright test at
`apps/e2e/tests/regressions/<KEY>.spec.ts` that fails before the fix. A unit test
alone doesn't meet this step. Use the media-health helpers in `apps/e2e/utils/` where
they exist. Where the container can't run it (e.g. H.264/AAC media), let CI prove it
and say so in the PR.

## Builder, step 5: a changeset for user-visible changes

The builder role only. Adds to step 5 ("Open the PR"). ESCSUITE-384 added it.

Before opening the PR, a change a user can notice (a fix, new or changed behaviour,
new or changed wording in the UI) adds one `.changeset/escsuite-<n>-<slug>.md` file.
It lists each affected package (`@escapesuite/plan`, `@escapesuite/craft`,
`@escapesuite/artist`, `@escapesuite/shared`, `@escapesuite/headless-artist`) as
`patch`, or `minor` for a new feature, and its text tells users what changed in plain
words, not how the code changed (see the existing files in `.changeset/`). A PR that
only changes tests, CI, docs, dependencies or `.claude/` adds none. The PR body says
which it is.

## Builder, step 4: the reviewer checks the test's layer and the changeset

The `reviewer` subagent, when the builder hands it a diff. Adds to its checklist. Moved
here from a hand edit of the vendored `.claude/agents/reviewer.md`, which a refresh
overwrites.

Check the test is at the layer where the bug is visible: if the user sees it in the
browser, a Playwright test must fail without the change, not only a unit test (the
**Builder, step 2** rule above). Block on a UI bug fixed with a unit test alone.

Also check the changeset (the **Builder, step 5** rule above): block when a
user-visible change has no `.changeset/*.md` file, when a package it changes is missing
from that file, or when the text describes code instead of what users notice.

## Main must stay green, step 1: the nightly

Every role that runs **Main must stay green**. Adds to step 1. Moved here from the
vendored policy, where ESCAPESUITE #933 added it.

Once a nightly workflow exists (ESCSUITE-353), also check its latest run on `main`: a
red nightly counts as a red `main` for steps 2 and 3 of **Main must stay green**.

## Shipped files (adds, every role)

Adds to the builder's **Formerly owner-merge**, **Shipped files** (BORG-329), which covers only the
paths a local file names. ESCSUITE-660 added it. Every role that classes a ticket or a PR reads it.

- **Shipped for the customer to run:** `services/headless-artist/Dockerfile` and
  `services/headless-artist/examples/`. Both are in the render kit's `package.json` `files` list, so
  they are in the kit tarball each `vX.Y.Z` release attaches. CI's `kit-docker` job builds the
  same image locally as a check; it hosts nothing.
- **Our hosting or release, still the owner's:** the root `vercel.json`,
  `.github/workflows/release.yml` and `.github/workflows/standalone-release.yml`.
- For this rule, a path this section doesn't name counts as hosting. Not named, because they are in
  no release asset: the server configs `scripts/server-headers.mjs` writes to `dist-server/` and the
  apps' `.env.example` files.

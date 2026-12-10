#!/usr/bin/env bash
# Installs the system packages Playwright's browsers need, retrying through
# apt mirror stalls and outages (ESCSUITE-552, ESCSUITE-583). Every
# `playwright install-deps` step in .github/workflows/ runs it:
#
#   bash scripts/playwright-install-deps.sh chromium [firefox webkit ...]
#
# Run it as the runner user, never under sudo: it calls sudo itself for apt,
# and pnpm must not run as root.
#
# It makes up to $ATTEMPTS attempts. Each runs `apt-get update` (a fresh
# package index, in case the mirror moved on) and then `playwright
# install-deps`, both bounded together by coreutils `timeout`, so a mirror that
# hangs fails that attempt instead of the whole step. Between attempts it kills
# whatever is left of the failed attempt's process group (`timeout` returns as
# soon as its child dies, so an apt-get or dpkg under sudo that outlived its
# SIGTERM would keep apt's lock into the next attempt), repairs a half-done
# install with `dpkg --configure -a`, and waits 60, 120, then 240 s: about 10
# minutes of retrying in all, long enough to ride out a short mirror outage.
#
# If every attempt fails, it says so as a CI infrastructure failure, not a test
# failure, both as an annotation and in the job summary, and exits 1.
#
# Worst case: 4 x (4m + 30s kill grace) + (60 + 120 + 240) s of waits
# + 3 x (50s + 10s kill grace) of dpkg = 28 min. Each step running it has timeout-minutes: 29;
# scripts/playwright-install-deps-retry.test.mjs reads the constants below and
# checks every step and job still fits them.
#
# Env (for tests): SUDO (default sudo), SLEEP (default sleep), ATTEMPT_TIMEOUT
# (default 4m). Tests: scripts/playwright-install-deps-script.test.mjs.
set -uo pipefail

if [ $# -eq 0 ]; then
  echo "usage: $0 <browser>..." >&2
  exit 2
fi

ATTEMPTS=4
ATTEMPT_TIMEOUT="${ATTEMPT_TIMEOUT:-4m}"
KILL_GRACE=30s
SLEEPS=(60 120 240)
DPKG_TIMEOUT=50s
DPKG_KILL_GRACE=10s

export SUDO="${SUDO:-sudo}"
SLEEP="${SLEEP:-sleep}"
what="playwright install-deps $*"
start=$SECONDS

for ((attempt = 1; attempt <= ATTEMPTS; attempt++)); do
  # Backgrounded, `timeout` puts itself in a process group of its own, whose id
  # is its pid, so the whole attempt can be killed below.
  timeout -k "$KILL_GRACE" "$ATTEMPT_TIMEOUT" bash -c \
    '"$SUDO" apt-get update && pnpm --filter=@escapesuite/e2e exec playwright install-deps "$@"' \
    _ "$@" &
  pid=$!
  if wait "$pid"; then
    exit 0
  fi
  "$SUDO" kill -KILL -- "-$pid" 2>/dev/null || true
  echo "::warning::${what} failed (attempt ${attempt}/${ATTEMPTS})"
  if ((attempt < ATTEMPTS)); then
    "$SUDO" timeout -k "$DPKG_KILL_GRACE" "$DPKG_TIMEOUT" dpkg --configure -a || true
    "$SLEEP" "${SLEEPS[attempt - 1]}"
  fi
done

minutes=$(((SECONDS - start + 30) / 60))
echo "::error title=CI infrastructure (not a test failure)::${what} failed after ${ATTEMPTS} attempts over ${minutes} min; no test ran"
{
  echo "### CI infrastructure failure (not a test failure)"
  echo
  echo "\`${what}\` failed after ${ATTEMPTS} attempts over ${minutes} min, so no test ran in this job."
  echo "The runner could not install the system packages the browsers need, usually because an"
  echo "Ubuntu apt mirror is down or stalled. Re-run the failed jobs once the mirror recovers."
  echo
} >> "${GITHUB_STEP_SUMMARY:-/dev/null}"
exit 1

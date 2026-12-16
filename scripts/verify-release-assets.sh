#!/usr/bin/env bash
# Verifies a published GitHub Release the way a user would (ESCSUITE-401):
# downloads every asset, then checks that
#   1. SHA256SUMS.txt names exactly the release's other assets, no more, no
#      less, except the provenance bundle (*.intoto.jsonl, ESCSUITE-563), which
#      it must not list;
#   2. every asset matches its SHA256SUMS.txt entry (sha256sum -c);
#   3. every asset but the bundle, SHA256SUMS.txt included, has a
#      build-provenance attestation from this repository (gh attestation
#      verify), and, when the release carries the bundle, is also verified
#      against it (gh attestation verify --bundle);
#   4. every build (*.html, *.tgz), the offline docs file (ESCAPESUITE-docs-*.html)
#      excepted, has an SPDX SBOM attestation over its digest,
#      and every build but a -latest.html alias has its <name>.spdx.json on the
#      release, while every .spdx.json there names a build (ESCSUITE-430).
# A release may carry at most one *.intoto.jsonl. Exits non-zero if any check
# fails. standalone-release.yml runs it, with --require-bundle, against the
# umbrella release it has just published (per-package releases carry no builds
# since ESCSUITE-585); docs/VERIFY.md gives users the same steps.
#
# Usage: verify-release-assets.sh [--require-bundle] <tag> <owner/repo> [<signer-workflow>]
#   <signer-workflow>, e.g. owner/repo/.github/workflows/standalone-release.yml,
#   also requires each attestation to have been signed by that workflow.
#   --require-bundle fails a release that carries no *.intoto.jsonl bundle.
#   Without it (older releases have none) a missing bundle still passes.
# Env: VERIFY_DOWNLOAD_ATTEMPTS (default 6), VERIFY_RETRY_SECONDS (default 10).
# Needs `gh` signed in (GH_TOKEN in Actions) with read access to the repository.
# Tests: scripts/verify-release-assets.test.mjs (pnpm test:scripts).
set -euo pipefail

usage() {
  echo "usage: $0 [--require-bundle] <tag> <owner/repo> [<signer-workflow>]" >&2
  exit 2
}

REQUIRE_BUNDLE=0
positional=()
for arg in "$@"; do
  case "$arg" in
    --require-bundle) REQUIRE_BUNDLE=1 ;;
    -*) usage ;;
    *) positional+=("$arg") ;;
  esac
done
if [ "${#positional[@]}" -lt 2 ] || [ "${#positional[@]}" -gt 3 ]; then
  usage
fi

TAG=${positional[0]}
REPO=${positional[1]}
SIGNER_WORKFLOW=${positional[2]:-}
ATTEMPTS=${VERIFY_DOWNLOAD_ATTEMPTS:-6}
RETRY_SECONDS=${VERIFY_RETRY_SECONDS:-10}
SUMS=SHA256SUMS.txt
SBOM_PREDICATE=https://spdx.dev/Document/v2.3

if command -v sha256sum >/dev/null 2>&1; then
  sha256() { sha256sum "$@"; }
else
  sha256() { shasum -a 256 "$@"; }
fi

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
assets="$work/assets"

# A release created seconds ago is not always visible to the API yet.
attempt=1
while :; do
  rm -rf "$assets"
  mkdir "$assets"
  if gh release download "$TAG" --repo "$REPO" --dir "$assets"; then
    break
  fi
  if [ "$attempt" -ge "$ATTEMPTS" ]; then
    echo "::error::could not download release $TAG from $REPO after $ATTEMPTS attempts"
    exit 1
  fi
  echo "Download of $TAG failed (attempt $attempt/$ATTEMPTS); retrying in ${RETRY_SECONDS}s"
  attempt=$((attempt + 1))
  sleep "$RETRY_SECONDS"
done

cd "$assets"
echo "Release $TAG assets:"
ls -l

if [ ! -f "$SUMS" ]; then
  echo "::error::release $TAG has no $SUMS"
  exit 1
fi

# The provenance bundle (ESCSUITE-563): the release's build-provenance
# attestation as an asset. It is the attestation, so it is neither in the sums
# nor attested itself; at most one may be on the release.
bundles=()
for f in *.intoto.jsonl; do
  if [ -f "$f" ]; then bundles+=("$f"); fi
done
if [ "${#bundles[@]}" -gt 1 ]; then
  echo "::error::release $TAG carries more than one provenance bundle: ${bundles[*]}"
  exit 1
fi
BUNDLE=${bundles[0]:-}
if [ -z "$BUNDLE" ] && [ "$REQUIRE_BUNDLE" -eq 1 ]; then
  echo "::error::release $TAG carries no provenance bundle (*.intoto.jsonl)"
  exit 1
fi
if [ -n "$BUNDLE" ] && [ ! -s "$BUNDLE" ]; then
  echo "::error::provenance bundle $BUNDLE on $TAG is empty"
  exit 1
fi

# 1. SHA256SUMS.txt lists exactly the other assets, the bundle aside, in
# coreutils format.
if grep -nEv '^[0-9a-f]{64}  [^ /][^/]*$' "$SUMS"; then
  echo "::error::$SUMS on $TAG has malformed lines (above); expected '<sha256>  <file name>'"
  exit 1
fi
listed=$(sed -E 's/^[0-9a-f]{64}  //' "$SUMS" | LC_ALL=C sort)
if [ -n "$BUNDLE" ] && grep -qxF -- "$BUNDLE" <<<"$listed"; then
  echo "::error::$BUNDLE must not be listed in $SUMS on $TAG: the bundle is the attestation, not an attested asset"
  exit 1
fi
present=$(for f in *; do
  if [ "$f" != "$SUMS" ] && [ "$f" != "$BUNDLE" ] && [ -f "$f" ]; then echo "$f"; fi
done | LC_ALL=C sort)
if [ "$listed" != "$present" ]; then
  echo "::error::$SUMS on $TAG does not list exactly the release's assets"
  echo "Listed in $SUMS but not on the release:"
  LC_ALL=C comm -23 <(echo "$listed") <(echo "$present") | sed 's/^/  /'
  echo "On the release but not listed in $SUMS:"
  LC_ALL=C comm -13 <(echo "$listed") <(echo "$present") | sed 's/^/  /'
  exit 1
fi

# 2. Every asset matches its checksum.
if ! sha256 -c "$SUMS"; then
  echo "::error::checksum mismatch on $TAG (see FAILED lines above)"
  exit 1
fi

# 3. Every asset but the bundle has a build-provenance attestation, checked
# through GitHub's attestation API and, when the release carries the bundle,
# against the bundle too. Check them all before failing, so one bad asset
# never hides the state of the others.
signer_args=()
if [ -n "$SIGNER_WORKFLOW" ]; then
  signer_args=(--signer-workflow "$SIGNER_WORKFLOW")
fi
unattested=()
unbundled=()
for f in *; do
  if [ "$f" = "$BUNDLE" ]; then continue; fi
  if ! gh attestation verify "$assets/$f" --repo "$REPO" "${signer_args[@]+"${signer_args[@]}"}"; then
    unattested+=("$f")
  fi
  if [ -n "$BUNDLE" ] && ! gh attestation verify "$assets/$f" --repo "$REPO" --bundle "$assets/$BUNDLE" \
    "${signer_args[@]+"${signer_args[@]}"}"; then
    unbundled+=("$f")
  fi
done
provenance_problems=0
if [ "${#unattested[@]}" -gt 0 ]; then
  echo "::error::no valid build-provenance attestation on $TAG for: ${unattested[*]}"
  provenance_problems=1
fi
if [ "${#unbundled[@]}" -gt 0 ]; then
  echo "::error::not verified against $BUNDLE on $TAG for: ${unbundled[*]}"
  provenance_problems=1
fi
if [ "$provenance_problems" -ne 0 ]; then
  exit 1
fi

# 4. Every build ships with an SBOM and an SBOM attestation over the build.
# A -latest.html alias has the same bytes as its versioned file, so it shares
# that file's SBOM and attestation instead of carrying its own .spdx.json.
# The offline docs file (ESCAPESUITE-docs-*.html, ESCSUITE-588) is not a
# build: it ships no code (its policy is script-src 'none'), so there are no
# dependencies for an SBOM to list. Steps 1-3 above still cover it.
builds=()
for f in *; do
  case "$f" in
    ESCAPESUITE-docs-*.html) ;;
    *.html | *.tgz) builds+=("$f") ;;
  esac
done
if [ "${#builds[@]}" -eq 0 ]; then
  echo "::error::release $TAG carries no build (*.html or *.tgz)"
  exit 1
fi
sbom_problems=0
for f in "${builds[@]}"; do
  case "$f" in
    *-latest.html) continue ;;
  esac
  if [ ! -f "${f%.*}.spdx.json" ]; then
    echo "::error::$f has no ${f%.*}.spdx.json on $TAG"
    sbom_problems=1
  fi
done
for f in *.spdx.json; do
  [ -f "$f" ] || continue
  stem=${f%.spdx.json}
  if [ ! -f "$stem.html" ] && [ ! -f "$stem.tgz" ]; then
    echo "::error::$f describes no build on $TAG (expected $stem.html or $stem.tgz)"
    sbom_problems=1
  fi
done
no_sbom=()
for f in "${builds[@]}"; do
  if ! gh attestation verify "$assets/$f" --repo "$REPO" --predicate-type "$SBOM_PREDICATE" \
    "${signer_args[@]+"${signer_args[@]}"}"; then
    no_sbom+=("$f")
  fi
done
if [ "${#no_sbom[@]}" -gt 0 ]; then
  echo "::error::no valid SBOM attestation on $TAG for: ${no_sbom[*]}"
  sbom_problems=1
fi
if [ "$sbom_problems" -ne 0 ]; then
  exit 1
fi

bundle_note=""
if [ -n "$BUNDLE" ]; then
  bundle_note=", also verified against the release's own bundle $BUNDLE"
fi
echo "Verified $TAG: every asset matches $SUMS and carries a build-provenance attestation from $REPO${bundle_note}, and every build an SBOM and its attestation."

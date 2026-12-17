# Verify your download

The offline builds (`ESCAPECRAFT-<version>.html`, `ESCAPEARTIST-<version>.html`, their
`-latest.html` copies) and the headless render kit (`escapesuite-headless-artist-<version>.tgz`)
come from [GitHub Releases](https://github.com/Bonham-Technologies/ESCAPESUITE/releases). Every
release that carries them also carries:

- **`SHA256SUMS.txt`**: the SHA-256 checksum of every other file on that release, except the
  `.intoto.jsonl` bundle below.
- **A build-provenance attestation** for every file except that bundle, `SHA256SUMS.txt`
  included: a signed statement from GitHub that this repository's release workflow produced
  that exact file, and from which commit. Signing uses [Sigstore](https://www.sigstore.dev/)
  through
  [GitHub artifact attestations](https://docs.github.com/actions/security-for-github-actions/using-artifact-attestations).
- **The attestation itself, `ESCAPESUITE-v<version>.intoto.jsonl`**: the same build-provenance
  attestation as a file on the release, so you can check a download against it without asking
  GitHub's attestation API for it. See
  [Check against the release's own bundle](#check-against-the-releases-own-bundle).
- **An SBOM for every build** (`<build name>.spdx.json`, e.g. `ESCAPEARTIST-<version>.spdx.json`):
  a machine-readable [SPDX 2.3](https://spdx.dev/) list of the open-source packages inside that
  build, with versions, licences and package URLs, and an **SBOM attestation** that ties it to
  the build's exact bytes. See [step 4](#4-check-the-sbom).

The two offline files and the offline docs are also **reproducible**: build the release's source yourself and you
get the same bytes, so the same SHA-256 as `SHA256SUMS.txt`. See
[step 6](#6-rebuild-it-yourself).

Check both before you copy a build onto an isolated network. Releases published before this
check existed (v2.18.27 and earlier) carry neither: if a release has no `SHA256SUMS.txt`, use
a newer one. Releases published before the SBOMs existed carry no `.spdx.json` files, and
releases published before the bundle existed carry no `.intoto.jsonl` file.

Releases also carry the **offline docs**, `ESCAPESUITE-docs-<version>.html` and its
`ESCAPESUITE-docs-latest.html` copy: every page of the user guide in one HTML file, for reading
with no network ([Air-gapped deployment](user/offline.md#the-offline-docs-file)). It is in
`SHA256SUMS.txt`, has a build-provenance attestation and rebuilds byte for byte like the two
offline apps, but has no SBOM: it holds no code (its policy is `script-src 'none'`), so there
are no packages inside it to list. Releases published before the offline docs existed don't
have one.

## 1. Download the file and its `SHA256SUMS.txt` from the same release

Open the release you want and download your file and `SHA256SUMS.txt` into one folder.
Always compare a file against the `SHA256SUMS.txt` **from the release you downloaded it from**.

**About `-latest.html`.** `ESCAPECRAFT-latest.html` and `ESCAPEARTIST-latest.html` are
replaced by a new build with every release. The escapesuite.tech download buttons and
`.../releases/latest/download/...-latest.html` always give you the newest one, so its checksum
changes every release. Download it together with
`https://github.com/Bonham-Technologies/ESCAPESUITE/releases/latest/download/SHA256SUMS.txt`.
If the check fails, a release may have landed between the two downloads: download both again.
A `-latest.html` file is byte-for-byte the same as the versioned file on the same release,
so you can also keep the versioned name once you have checked it.

Download the builds from a `v<version>` release. The per-package releases
(`@escapesuite/craft@<version>`, `@escapesuite/artist@<version>`,
`@escapesuite/headless-artist@<version>`) carry only their release notes: GitHub's immutable
releases take no files after a release is published, so newer ones have no build attached.
Older per-package releases may still carry one build each and their own `SHA256SUMS.txt`.
Those were built by a different workflow from the `v<version>` release, so the same file name
on the two can have a different checksum. Check each against its own release's sums.

## 2. Check the checksum

Run these in the folder that holds both files. Replace the file name with yours.

**Linux**

```bash
sha256sum -c --ignore-missing SHA256SUMS.txt
```

It prints `ESCAPEARTIST-<version>.html: OK` for each file you downloaded. Anything else
(`FAILED`, or no line for your file) means the file does not match: delete it and download it
again.

**macOS**

```bash
grep ' ESCAPEARTIST-<version>.html$' SHA256SUMS.txt | shasum -a 256 -c
```

It prints `ESCAPEARTIST-<version>.html: OK`.

**Windows (PowerShell)**

```powershell
$file = 'ESCAPEARTIST-<version>.html'
$expected = ((Select-String -Path SHA256SUMS.txt -SimpleMatch "  $file").Line -split '\s+')[0]
$actual = (Get-FileHash $file -Algorithm SHA256).Hash
if ($expected -and $actual -eq $expected) { 'OK' } else { 'MISMATCH: do not use this file' }
```

(`-eq` ignores case, so the upper-case hash from `Get-FileHash` matches the lower-case one in
the file.)

A matching checksum shows the file arrived intact and is the one that release lists. It does
not show who made the release; step 3 does.

## 3. Check the build provenance

You need the [GitHub CLI](https://cli.github.com/) (`gh`), signed in with `gh auth login`. Any
GitHub account works; the repository is public.

```bash
gh attestation verify ESCAPEARTIST-<version>.html -R Bonham-Technologies/ESCAPESUITE
```

It ends with `✓ Verification succeeded!` and names the workflow and commit that built the file.
Any other result means the file was not produced by this repository's release workflow: do
not use it. Run it for each file you downloaded, `SHA256SUMS.txt` included:
every file except the `.intoto.jsonl` bundle, which is the attestation rather than a file it
covers.

To also require the exact workflow that published the file, add `--signer-workflow`:

- `v<version>` releases:
  `--signer-workflow Bonham-Technologies/ESCAPESUITE/.github/workflows/standalone-release.yml`
- older per-package `@escapesuite/...` releases that carry a build:
  `--signer-workflow Bonham-Technologies/ESCAPESUITE/.github/workflows/release.yml`

### Check against the release's own bundle

Newer `v<version>` releases also carry `ESCAPESUITE-v<version>.intoto.jsonl`. It is the
[Sigstore bundle](https://docs.sigstore.dev/about/bundle/) that holds the release's one
build-provenance attestation, which covers every other file on the release. Download it from
the same release as your file and pass it with `--bundle`:

```bash
gh attestation verify ESCAPEARTIST-<version>.html -R Bonham-Technologies/ESCAPESUITE \
  --bundle ESCAPESUITE-v<version>.intoto.jsonl
```

It ends with `✓ Verification succeeded!`, as above, and `--signer-workflow` works the same way.
`gh` then reads the attestation from the file instead of from GitHub's attestation API. It
still fetches Sigstore's trust root unless you also pass `--custom-trusted-root` (next
section). The bundle is a Sigstore bundle for `gh attestation verify --bundle` (or another
Sigstore verifier). It is not SLSA-generator provenance, so `slsa-verifier` does not check it.
The bundle is not in `SHA256SUMS.txt` and has no attestation of its own: it is signed itself,
and a changed bundle fails verification.

### On a machine with no internet

`gh attestation verify` normally fetches the attestation from GitHub. To check a file on an
air-gapped machine, fetch what it needs on a connected one first, and carry those files across
with the build:

```bash
# On the connected machine, in the folder with the file:
gh attestation download ESCAPEARTIST-<version>.html -R Bonham-Technologies/ESCAPESUITE
gh attestation trusted-root > trusted_root.jsonl
```

The first command writes `sha256:<digest>.jsonl`, the attestation bundle. On a release that
carries `ESCAPESUITE-v<version>.intoto.jsonl`, you can carry that file across instead and pass
it to `--bundle`. On the air-gapped machine, with `gh` installed:

```bash
gh attestation verify ESCAPEARTIST-<version>.html -R Bonham-Technologies/ESCAPESUITE \
  --bundle sha256:<digest>.jsonl --custom-trusted-root trusted_root.jsonl
```

## 4. Check the SBOM

Each build's SBOM sits next to it on the same release: `ESCAPECRAFT-<version>.spdx.json`,
`ESCAPEARTIST-<version>.spdx.json` and `escapesuite-headless-artist-<version>.spdx.json`. A
`-latest.html` file has the same bytes as the versioned build on that release, so it uses that
build's SBOM. The SBOM lists the production dependencies only (what can end up inside the
build, such as React, Mediabunny and zustand), never the tools used to build or test it. The
headless kit's SBOM lists both the CLI's dependencies and those of the ESCAPEARTIST render
bundle its `headless.html` contains. The CLI's dependencies are Playwright and, marked as an
optional dependency (`OPTIONAL_DEPENDENCY_OF`), `@aws-sdk/client-s3` with its own dependencies:
a plain `npm install` of the kit installs it unless you pass `--omit=optional`.

The offline docs file (`ESCAPESUITE-docs-<version>.html`) has no SBOM and no SBOM attestation:
it contains no code, only the guide's text and styles. Check it with steps 2 and 3 like any
other file.

The `.spdx.json` file is in `SHA256SUMS.txt` and has its own build-provenance attestation, so
steps 2 and 3 check it like any other file. To check that it is the SBOM this repository's
release workflow published **for your build**, verify the build's SBOM attestation:

```bash
gh attestation verify ESCAPEARTIST-<version>.html -R Bonham-Technologies/ESCAPESUITE \
  --predicate-type https://spdx.dev/Document/v2.3
```

It ends with `✓ Verification succeeded!`. To print the attested SBOM and compare it with the
`.spdx.json` file, add `--format json --jq '.[].verificationResult.statement.predicate'`.
`--signer-workflow` works here as in step 3.

Any SPDX tool reads the file, for example `pyspdxtools -i ESCAPEARTIST-<version>.spdx.json`
from [spdx-tools](https://github.com/spdx/tools-python) to validate it, or a vulnerability
scanner such as `grype sbom:ESCAPEARTIST-<version>.spdx.json`.

## 5. How the offline file is locked down

Each offline file (`ESCAPECRAFT-…html`, `ESCAPEARTIST-…html`) carries a Content-Security-Policy
in a `<meta>` tag near the top of the file, before any script. The browser enforces it: the page
may load only what is inside the file itself, and it may not fetch from, connect to or send to
any server, with the exceptions under **What the policy does not block** below. No directive
admits `http:`, `https:`, `ws:`, `wss:` or a host name, and there is no `'self'`.

To read it, run this in the folder with the file (it prints one line, the tag):

```bash
grep -o '<meta http-equiv="Content-Security-Policy"[^>]*>' ESCAPEARTIST-<version>.html
```

On Windows (PowerShell):

```powershell
(Select-String -Path ESCAPEARTIST-<version>.html -Pattern '<meta http-equiv="Content-Security-Policy"[^>]*>').Matches[0].Value
```

You can also open the file in your browser, press Ctrl+U (⌥⌘U on a Mac) to view its source, and
read the tag in the first lines. What the policy allows:

- `default-src 'none'`: anything not listed below is refused, including every `fetch`, XHR,
  WebSocket, font, frame and plug-in.
- `script-src`: the file's own inline scripts, named by their SHA-256 hashes (not
  `'unsafe-inline'`). ESCAPECRAFT also allows `blob:` and `data:` here, for the audio-capture
  module it creates in the page. ESCAPEARTIST also allows `'wasm-unsafe-eval'`, so it can compile
  the WebAssembly speech runtime you bring in your own speech model folder (see
  `docs/user/offline.md`); it allows no JavaScript `eval` and no source, and the file itself
  carries no WebAssembly.
- `worker-src blob:` (ESCAPEARTIST): the video decode worker, which is inside the file.
- `connect-src data: blob:` (ESCAPEARTIST): a `?video=` address that carries the video itself.
  A `?video=` address on a server is refused, and the editor says so.
- `style-src 'unsafe-inline'`, `img-src data: blob:`, `media-src blob:`: the file's own styles,
  icons, thumbnails and the recordings and clips you play.
- `base-uri 'none'` and `form-action 'none'`.

Step 2 matters here too: someone who edits the file can remove the tag, and the checksum then
no longer matches.

**What the policy does not block.** A page's Content-Security-Policy governs what the page
itself loads and sends. It does not cover:

- **Going to another page.** The policy does not stop the tab, or a new window, from going to
  another address, such as a link you click. The offline apps' only links to another site are in
  their help sheets: the network readout's two links to the hosted Known limitations page, and one
  link per app to its guide in the hosted docs (`/docs/recording` in ESCAPECRAFT, `/docs/editing`
  in ESCAPEARTIST). That is how they are built, not something the policy enforces. Once the tab is on another page, that page's own rules apply.
- **Your browser's own traffic.** The browser can still go online for its own reasons:
  updates, safe-browsing checks, sync, crash reports, and, the first time you transcribe in
  ESCAPEARTIST, downloading a speech language pack for the language you picked. The browser
  downloads that pack itself; no page policy covers it. Without a network, transcription works
  only if the pack is already installed.
- **WebRTC.** The policy has no directive for WebRTC peer-to-peer connections, which reach
  other machines without a `fetch`. Neither offline app contains WebRTC code, so only code added
  to the page from outside it, such as an extension's, could open one.
- **Browser extensions.** An extension that can read pages can read this one and make its own
  requests.
- **The rest of your computer.** The policy limits one browser tab. For a machine that must
  not reach a network, disconnect the machine.

CI checks the policy in Chromium on every change: each offline file carries exactly one tag,
before any script, admitting no network source; an injected `fetch`, WebSocket and remote image
are each refused with a `securitypolicyviolation` event; and recording, editing, export (WebM,
MP4 and GIF), the decode worker and transcription (with a stand-in recogniser, as the test
browser has none) run with no violation. Firefox and Safari enforce the same `<meta>` policy,
but CI does not run these checks in them.

## 6. Rebuild it yourself

The offline files `ESCAPECRAFT-<version>.html` and `ESCAPEARTIST-<version>.html`, the offline
docs `ESCAPESUITE-docs-<version>.html` where the release has one, and their `-latest.html`
copies, are reproducible. Build the source of the release they came from and
you get byte-for-byte the same files. Checksums and the attestation tell you that GitHub's
release workflow built a file. A rebuild also shows that the file holds nothing but this
repository's public source and the dependency versions its lockfile pins, without relying on
GitHub.

You need [git](https://git-scm.com/), **Node.js 24** (the version the release workflow uses)
and **pnpm 9.15.4** (the version `package.json` names in `packageManager`; `corepack enable`
installs it for you). Use the `SHA256SUMS.txt` of the `v<version>` release: its tag names
the commit the files were built from.

```bash
git clone --depth 1 --branch v<version> https://github.com/Bonham-Technologies/ESCAPESUITE.git
cd ESCAPESUITE
corepack enable          # may need sudo; or: npm install -g pnpm@9.15.4
pnpm install --frozen-lockfile
pnpm build:standalone
node scripts/compare-builds.mjs --sums /path/to/SHA256SUMS.txt
```

The last command hashes the three files the build wrote, `apps/craft/dist/index.html`,
`apps/artist/dist/index.html` and `apps/plan/dist-docs/docs.html`, and compares them with the
release's entries for `ESCAPECRAFT-<version>.html`, `ESCAPEARTIST-<version>.html`,
`ESCAPESUITE-docs-<version>.html` (named by the release's own version, the higher of the two
apps') and their `-latest.html` copies.
It prints `match` for each and ends with `Every offline build is byte-for-byte identical.`
Anything else exits non-zero and names the file that differs. To check by hand instead, run
`sha256sum apps/craft/dist/index.html apps/artist/dist/index.html apps/plan/dist-docs/docs.html`
(`shasum -a 256` on macOS) and compare with the lines in `SHA256SUMS.txt`: the built files are
the release files under another name. Tags from before this step existed have no
`scripts/compare-builds.mjs`, so check those by hand, and CI never rebuilt them. `pnpm install` downloads the dependencies, so this step needs the
internet. Do it on a connected machine.

**What is reproducible, and what is not:**

- **The two offline files and the offline docs are.** CI builds them twice for every change,
  from two checkouts in different directories, with different time zones, locales and umasks.
  It fails on any byte difference (workflow `reproducible-build.yml`). After each `v<version>`
  release, the release workflow rebuilds them from the new tag and checks them against that
  release's `SHA256SUMS.txt`. The build reads no clock, no absolute path and no machine
  name.
- **Operating system.** CI proves this on Linux (x86-64). The build uses some native tools
  that differ by platform, so macOS and Windows should give the same bytes, but CI does not
  check them. On Windows, the repository's `.gitattributes` checks every file out with LF
  line endings, whatever `core.autocrlf` says. A CRLF checkout builds different files.
- **Node.js version.** Use Node.js 24. A Node.js 22 build has given the same bytes too, but
  CI checks only Node.js 24. Always use the pnpm version above, with `--frozen-lockfile`, so
  you get exactly the dependency versions the release used.
- **Your environment.** `pnpm build:standalone` sets `VITE_BUILD_MODE` and `NODE_ENV` itself.
  Two things still change the bytes, and a release build uses neither: a `VITE_EDITOR_URL`
  (or any other `VITE_` variable) set in your shell, and a `.env` file in `apps/craft/` or
  `apps/artist/`. On a mismatch, `compare-builds.mjs` lists any it finds.
- **The headless render kit, `escapesuite-headless-artist-<version>.tgz`, is not
  reproducible**, or at least nothing checks that it is. Rely on its checksum and attestation
  (steps 2 and 3). The same goes for the `.spdx.json` SBOMs and `SHA256SUMS.txt` itself.
- **Older per-package `@escapesuite/...` releases** that carry a build were built by another
  workflow, and only the `v<version>` releases are rebuilt and compared after publishing. Rebuild against a
  `v<version>` release's `SHA256SUMS.txt`.

## What this does not cover

- The builds are not code-signed with a certificate.
- Only the two offline HTML files and the offline docs rebuild to the same bytes (step 6).
  The headless kit tarball, the SBOMs and `SHA256SUMS.txt` are not checked that way.
- PR preview builds (the `standalone-release` workflow artifact on a pull request) have no
  checksums file and no attestation. Use a release.

## For maintainers: if a release's verify job fails

`standalone-release.yml` checks what it has just published: its job **Verify Published
Release** runs `scripts/verify-release-assets.sh`, which downloads the
release and runs both checks above on every asset, then checks every asset against the
release's `.intoto.jsonl` bundle as well, failing a release that carries none or more than one,
then that every build (the offline docs excepted) has its
`.spdx.json` and an SBOM attestation (step 4). The job then rebuilds both offline
files and the offline docs from the new tag and compares them with the release's `SHA256SUMS.txt`, as step 6 does.
A red result means users cannot verify that release. Read the job log: it names the file and the check that failed. A transient
failure (GitHub not serving the new release or attestation yet) passes on a re-run of the
failed job. If the rebuild comparison fails, the published files do not rebuild from their
tag. Rebuild the tag locally with step 6's commands, then build a second checkout of it in
another directory and run `node scripts/compare-builds.mjs <checkout-a> <checkout-b>`. It
prints the first differing byte, which points at the input that varies. Fix the cause and publish a new patch version.
Re-running the workflow is not enough: `standalone-release.yml` only publishes a `v<version>`
release that does not exist yet, and only from the run for `main`'s head commit. Deleting the
release does not free its version either: with GitHub's immutable releases on, a published
release's tag likely cannot be reused, so expect the next version to be the fix.

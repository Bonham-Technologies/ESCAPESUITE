#!/usr/bin/env node

/**
 * Build script that combines all ESCAPE Suite apps into a single dist folder
 * for Vercel deployment.
 *
 * Output structure:
 * dist/
 * ├── index.html          (ESCAPEPLAN)
 * ├── 404.html            (ESCAPEPLAN's not-found page: served with status 404)
 * ├── privacy/index.html  (ESCAPEPLAN, one per hub route with its own head)
 * ├── assets/             (ESCAPEPLAN assets)
 * ├── craft/
 * │   └── index.html      (ESCAPECRAFT - single file)
 * └── artist/
 *     └── index.html      (ESCAPEARTIST - single file)
 *
 * Once `dist/` passes every check below, it is copied to `.vercel/output/static/`
 * and `.vercel/output/config.json` gets each scope's Content-Security-Policy,
 * whose `script-src` hashes the pages' own inline scripts (ESCSUITE-543,
 * `scripts/hosted-csp.mjs`). That Build Output API directory is what Vercel
 * deploys; `vercel.json`'s headers, redirects and rewrites still apply to it.
 *
 * `--intranet` (`pnpm build:intranet`, ESCSUITE-608) builds the same `dist/`
 * for a team's own internal web server instead: the apps are compiled with
 * `VITE_ANALYTICS=off`, so no analytics runtime is in any page (checked by
 * `scripts/intranet-build.mjs` before anything else is written), no
 * `.vercel/output/` is written, and `dist-server/` gets ready-made nginx, Caddy
 * and Apache configurations with the same headers, redirects and rewrites as
 * the hosted site (`scripts/server-headers.mjs`), read back path by path
 * (`scripts/server-config-readback.mjs`) before the build reports success.
 *
 * Every one of these outputs is mandatory. `turbo build --filter=<pkg>` exits
 * 0 even when the filtered package has no `build` task at all ("0 successful,
 * 0 total"), so a rename, a package split, or a task moved in `turbo.json`
 * would otherwise leave this script assembling (and reporting success for) a
 * `dist/` with an empty `craft/` or `artist/`. The checks below turn a
 * missing or empty app output into a fatal error instead — and, since
 * ESCSUITE-194's verification pass, also catch a `dist/` whose entry HTML
 * survived but whose referenced JS/CSS/worker chunks (`assets/*.js`,
 * `assets/*.css`, ARTIST's `decodeWorker-*.js`) did not: `verifyDistLayout`
 * scans each present entry HTML for its own same-origin references and
 * checks those exist too, rather than trusting four non-empty HTML files
 * alone.
 */

import { execSync } from 'child_process';
import {
  cpSync,
  mkdirSync,
  rmSync,
  existsSync,
  statSync,
  realpathSync,
  readFileSync,
  readdirSync,
} from 'fs';
import { join, dirname, posix, resolve } from 'path';
import { fileURLToPath } from 'url';
import { writeOfflineSupport } from './offline.mjs';
import { buildOutputProblems, htmlFiles, removeBuildOutput, writeBuildOutput } from './hosted-csp.mjs';
import { analyticsRuntimeProblems, hostedDocLinkProblems, releaseVideoProblems } from './intranet-build.mjs';
import { writeServerConfigs } from './server-headers.mjs';
import { conformancePaths, serverConfigProblems } from './server-config-readback.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');

/**
 * True when `filePath` exists and is a regular file with at least one byte.
 * An empty file — a build that created the shell but wrote nothing to it —
 * counts the same as a missing one: both mean there is nothing to publish.
 */
export function isNonEmptyFile(filePath) {
  if (!existsSync(filePath)) return false;
  const stats = statSync(filePath);
  return stats.isFile() && stats.size > 0;
}

/**
 * Checks whether one app's own build output directory actually produced
 * something to publish. `requiredFile` is the file that output is judged
 * by — `index.html` for every app in this repo, single-file builds
 * included.
 */
export function checkAppDist(appDistDir, requiredFile = 'index.html') {
  return isNonEmptyFile(join(appDistDir, requiredFile));
}

/**
 * Local JS/CSS asset paths an entry HTML references by an absolute,
 * root-relative `src="/…"` or `href="/…"` — the shape Vite emits for a build
 * that is not single-filed (ESCAPEPLAN's hub, the only one of the three with
 * a separate `assets/` directory). Resolved against `distDir` itself, since
 * the path is already root-relative.
 */
function absoluteAssetRefs(html) {
  const refs = new Set();
  for (const match of html.matchAll(/(?:src|href)="(\/[^"]+?\.(?:js|css))"/g)) {
    refs.add(match[1]);
  }
  return [...refs];
}

/**
 * Bare `<name>Worker-<hash>.js` filenames embedded inside an entry HTML's
 * inlined JS as a `new URL('decodeWorker-<hash>.js', import.meta.url)`
 * string — the hosted ESCAPEARTIST build's workers (the background-tab MP4
 * export's `decodeWorker`, and since ESCSUITE-607 the speech model's
 * `speechWorker`), which `apps/artist/singleFileBuild.js` leaves as ordinary
 * fetchable chunks beside `index.html` rather than inlining (see the
 * "Single-file Builds" in docs/reference/shared-infrastructure.md). Resolved against the HTML
 * file's own directory, since that is where Vite emits it.
 */
function workerChunkRefs(html) {
  const refs = new Set();
  for (const match of html.matchAll(/\b[a-z][A-Za-z0-9]*Worker-[A-Za-z0-9_-]+\.js\b/g)) {
    refs.add(match[0]);
  }
  return [...refs];
}

/**
 * Every local script/stylesheet/worker chunk `htmlPath` itself references,
 * that is missing or empty on disk. A `turbo build` cache hit restores
 * `outputs: ["dist/**"]` wholesale, so this is latent rather than observed —
 * but a narrowed output glob, a moved task, or a changed build target could
 * leave an entry HTML's hashed references pointing at nothing, and the
 * four-file check above would not notice: the HTML itself is present and
 * non-empty, the JS it needs is simply gone. Scanning the emitted HTML for
 * its own references, rather than hard-coding a filename pattern, is what
 * keeps this from going stale as the bundler's hashed output names change
 * between builds.
 */
function missingReferencedAssets(distDir, htmlPath) {
  const html = readFileSync(htmlPath, 'utf8');
  const missing = [];
  for (const ref of absoluteAssetRefs(html)) {
    const candidate = join(distDir, ref);
    if (!isNonEmptyFile(candidate)) missing.push(candidate);
  }
  for (const ref of workerChunkRefs(html)) {
    const candidate = join(dirname(htmlPath), ref);
    if (!isNonEmptyFile(candidate)) missing.push(candidate);
  }
  return missing;
}

/**
 * Verifies the combined `dist/` this script assembles has the fixed shape
 * `vercel.json`'s `outputDirectory` promises: a plan root page, its 404
 * fallback, and one `index.html` each for craft and artist — and that each
 * of those entry HTML files that IS present actually has the JS/CSS/worker
 * chunks it references. Returns the list of required or referenced paths
 * that are missing or empty — an empty array means every postcondition
 * holds.
 *
 * `rewrites` is `vercel.json`'s `rewrites` array (`main` passes the real
 * one): each destination must be in `dist/` too, or Vercel answers that
 * route with the 404 page. Since ESCSUITE-458 the hub's build writes one
 * HTML file per route (`privacy/index.html`, ...) for its own head, and this
 * is what stops a build that lost one from publishing.
 */
export function verifyDistLayout(distDir, rewrites = []) {
  const entryHtmlPaths = [
    ...new Set([
      join(distDir, 'index.html'),
      join(distDir, '404.html'),
      join(distDir, 'craft', 'index.html'),
      join(distDir, 'artist', 'index.html'),
      ...rewrites.map(({ destination }) => join(distDir, destination)),
    ]),
  ];
  const missing = entryHtmlPaths.filter((path) => !isNonEmptyFile(path));

  for (const htmlPath of entryHtmlPaths) {
    if (isNonEmptyFile(htmlPath)) {
      missing.push(...missingReferencedAssets(distDir, htmlPath));
    }
  }

  return missing;
}

/**
 * Why `notFoundHtml` (`dist/404.html`) is not a not-found page, or `[]` when it
 * is. Vercel serves it, with status 404, for every path that is neither a file
 * nor a rewrite, so its head must not be the home page's (`homeHtml`): before
 * ESCSUITE-489 it was a byte-for-byte copy of `index.html`, and every dead URL
 * unfurled as the home page, canonical and og:url included. The hub's build
 * writes it with its own head (`apps/plan/src/lib/routeMeta.ts`); this stops a
 * build that lost that from publishing.
 */
export function notFoundHeadProblems(notFoundHtml, homeHtml) {
  const first = (html, pattern) => pattern.exec(html)?.[1];
  const title = /<title>([\s\S]*?)<\/title>/;
  const description = /<meta\s+name="description"\s+content="([^"]*)"/;
  const problems = [];
  if (first(notFoundHtml, title) === first(homeHtml, title)) problems.push("has the home page's <title>");
  if (first(notFoundHtml, description) === first(homeHtml, description)) {
    problems.push("has the home page's meta description");
  }
  if (first(notFoundHtml, /<meta\s+name="robots"\s+content="([^"]*)"/) !== 'noindex') {
    problems.push('has no <meta name="robots" content="noindex">');
  }
  if (/<link\s+rel="canonical"/.test(notFoundHtml)) problems.push('has a rel="canonical" link');
  if (/<meta\s+property="og:url"/.test(notFoundHtml)) problems.push('has an og:url');
  return problems;
}

/**
 * The build's options from its command-line arguments: `{ intranet }`.
 * Throws on anything it does not know, so a typo never builds the hosted site
 * (analytics included) for a host that asked for the intranet one.
 */
export function parseBuildArgs(argv) {
  const options = { intranet: false };
  for (const arg of argv) {
    if (arg === '--intranet') options.intranet = true;
    else throw new Error(`unknown argument ${JSON.stringify(arg)}: the only option is --intranet`);
  }
  return options;
}

/** The environment the app builds run in: `VITE_ANALYTICS=off` for the intranet build. */
export function buildEnv({ intranet }, env = process.env) {
  return intranet ? { ...env, VITE_ANALYTICS: 'off' } : env;
}

/** Every file under `dir` as a served path (`/a/b.js`), sorted. */
function servedFiles(dir) {
  const found = [];
  const walk = (current, prefix) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      if (entry.isDirectory()) walk(join(current, entry.name), `${prefix}${entry.name}/`);
      else if (entry.isFile()) found.push(`/${prefix}${entry.name}`);
    }
  };
  walk(dir, '');
  return found.sort();
}

/**
 * Write `dist-server/` for the built site in `distDir` and read it back:
 * returns every way the written configs would answer a path differently from
 * the hosted model, or `[]`.
 */
export function writeAndCheckServerConfigs(distDir, outDir, vercelConfig) {
  const { plans, configs } = writeServerConfigs(distDir, outDir, vercelConfig);
  // From the listing, not a stat of each path: the configs are for servers that tell
  // /craft/ from /CRAFT/, and a stat on Windows or macOS does not (ESCSUITE-729).
  const files = servedFiles(distDir);
  const fileSet = new Set(files);
  const folders = new Set(['/']);
  for (const file of files) {
    for (let at = file.indexOf('/', 1); at !== -1; at = file.indexOf('/', at + 1)) folders.add(file.slice(0, at + 1));
  }
  // The file a path names, or no file at all if it leaves the site or is not valid percent-encoding.
  const plain = (path) => {
    try {
      const at = posix.join('/site', decodeURIComponent(path)).replace(/^\/site$/, '/site/');
      return at.startsWith('/site/') ? at.slice('/site'.length) : '\0';
    } catch {
      return '\0';
    }
  };
  return serverConfigProblems(plans, configs, {
    isFile: (path) => fileSet.has(plain(path)),
    isDirectory: (path) => folders.has(plain(path).replace(/\/?$/, '/')),
    paths: conformancePaths(files),
  });
}

/** The apps the combined build asks turbo for, by folder under `apps/`. */
export const BUILT_APPS = ['plan', 'craft', 'artist'];

/**
 * Empty each built app's `dist/` before `turbo build` (ESCSUITE-649).
 *
 * Vite empties `dist/` only when it really builds. A turbo cache hit restores
 * the cached `dist/**` on top of whatever is already there, so after
 * `pnpm build:deploy` the next `pnpm build:intranet` in the same checkout kept
 * the deploy build's analytics chunk beside the restored intranet files and
 * failed its own analytics check. Emptying first makes a cache hit restore
 * into an empty folder; a cache miss is unchanged. Only `dist/` is touched:
 * `apps/plan/dist-ssr` and `apps/artist/dist-headless` are not turbo outputs
 * of this build. A missing folder is fine.
 */
export function cleanAppDists(appsDir, apps = BUILT_APPS) {
  for (const app of apps) {
    rmSync(join(appsDir, app, 'dist'), { recursive: true, force: true });
  }
}

/** The intranet build's "still carries analytics" failure (ESCSUITE-608, ESCSUITE-649). */
export function analyticsFailureMessage(problems) {
  return (
    `\n❌ Build failed: the intranet build still carries analytics:\n   - ${problems.join('\n   - ')}\n` +
    '   If you built another kind (pnpm build:deploy) in this checkout, rerun with TURBO_FORCE=true.'
  );
}

/**
 * True when this file was executed, false when a test imported it.
 *
 * `import.meta.url` is already realpath'd, so argv[1] has to be too — otherwise
 * a checkout under a path containing a space (or any other character a URL
 * encodes) would compare unequal (the old guard's bug: `import.meta.url`
 * percent-encodes the path while `process.argv[1]` does not) and the script
 * would exit 0 having built nothing. When realpath itself fails (an unreadable
 * parent directory, a container mount that refuses it) the lexical comparison
 * is still right for the unsymlinked case, and a wrong `false` here is the
 * worst outcome available: a build that silently publishes nothing.
 */
export function isDirectRun(entry = process.argv[1]) {
  if (entry === undefined) return false;
  const modulePath = fileURLToPath(import.meta.url);
  const resolved = resolve(entry);
  try {
    return realpathSync(resolved) === modulePath;
  } catch {
    return resolved === modulePath;
  }
}

// Only run the build when this file is executed directly (not when its
// helpers are imported for testing).
if (isDirectRun()) {
  main();
}

function main() {
  let options;
  try {
    options = parseBuildArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`❌ ${error.message}`);
    process.exit(1);
  }
  const { intranet } = options;
  const distDir = join(root, 'dist');
  const buildOutputDir = join(root, '.vercel', 'output');
  const serverConfigDir = join(root, 'dist-server');
  const appsDir = join(root, 'apps');
  const failures = [];

  console.log(
    intranet
      ? '🏗️  Building ESCAPE Suite for an internal web server (no analytics)...\n'
      : '🏗️  Building ESCAPE Suite for production...\n'
  );

  // Clean dist directory
  if (existsSync(distDir)) {
    console.log('🧹 Cleaning dist directory...');
    rmSync(distDir, { recursive: true });
  }
  mkdirSync(distDir, { recursive: true });
  // A stale Build Output API directory from an earlier run must never be
  // deployed in place of this build (ESCSUITE-543). Only what this build
  // writes is removed: under `vercel build` the directory also holds the
  // CLI's own builds.json, which `vercel deploy --prebuilt` checks.
  removeBuildOutput(buildOutputDir);
  // Server configs from an earlier intranet build carry that build's script
  // hashes, so they never sit beside another build's dist/ (ESCSUITE-608).
  rmSync(serverConfigDir, { recursive: true, force: true });

  // A turbo cache hit restores dist/** over what is there, so an earlier
  // build of the other kind must not be left behind (ESCSUITE-649).
  cleanAppDists(appsDir);

  // Build all apps using Turbo
  console.log('📦 Building all apps with Turbo...\n');
  try {
    execSync(`pnpm turbo build ${BUILT_APPS.map((app) => `--filter=@escapesuite/${app}`).join(' ')}`, {
      cwd: root,
      stdio: 'inherit',
      env: buildEnv(options),
    });
  } catch (error) {
    console.error('❌ Build failed');
    process.exit(1);
  }

  console.log('\n📁 Assembling dist folder...\n');

  // Copy ESCAPEPLAN (main site) to dist root
  const planDist = join(appsDir, 'plan', 'dist');
  if (checkAppDist(planDist)) {
    console.log('  → Copying ESCAPEPLAN to dist/');
    // That includes 404.html: Vercel serves it, with status 404, for any path
    // that is neither a file nor one of vercel.json's rewrites (ESCSUITE-455).
    // The hub's build writes it, the hub's page with the not-found head
    // (ESCSUITE-489), and its router shows the not-found page there.
    cpSync(planDist, distDir, { recursive: true });
  } else {
    console.error('  ❌ ESCAPEPLAN dist not found or empty — nothing to publish');
    failures.push('ESCAPEPLAN');
  }

  // Copy ESCAPECRAFT to dist/craft
  const craftDist = join(appsDir, 'craft', 'dist');
  const craftOut = join(distDir, 'craft');
  if (checkAppDist(craftDist)) {
    console.log('  → Copying ESCAPECRAFT to dist/craft/');
    mkdirSync(craftOut, { recursive: true });
    cpSync(craftDist, craftOut, { recursive: true });
  } else {
    console.error('  ❌ ESCAPECRAFT dist not found or empty — nothing to publish');
    failures.push('ESCAPECRAFT');
  }

  // Copy ESCAPEARTIST to dist/artist
  const artistDist = join(appsDir, 'artist', 'dist');
  const artistOut = join(distDir, 'artist');
  if (checkAppDist(artistDist)) {
    console.log('  → Copying ESCAPEARTIST to dist/artist/');
    mkdirSync(artistOut, { recursive: true });
    cpSync(artistDist, artistOut, { recursive: true });
  } else {
    console.error('  ❌ ESCAPEARTIST dist not found or empty — nothing to publish');
    failures.push('ESCAPEARTIST');
  }

  const { rewrites } = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));

  // Offline after the first visit (ESCSUITE-469): one service worker, web
  // manifest and registration per app, written into the hosted dist/ only.
  // `ESCAPESUITE_SERVICE_WORKER=off` is the kill switch
  // (docs/reference/vercel-deployment.md, "Offline after the first visit").
  if (failures.length === 0) {
    const killSwitch = process.env.ESCAPESUITE_SERVICE_WORKER === 'off';
    console.log(`  → Writing offline support${killSwitch ? ' (kill switch: unregistering workers)' : ''}`);
    try {
      for (const { app, buildId, precache } of writeOfflineSupport(distDir, rewrites, { killSwitch })) {
        console.log(`    ${app}: ${buildId ? `build ${buildId}, ${precache.length} files precached` : 'kill switch'}`);
      }
    } catch (error) {
      console.error(`  ❌ Offline support: ${error.message}`);
      failures.push('offline support');
    }
  }

  const missingOutputs = verifyDistLayout(distDir, rewrites);
  if (missingOutputs.length > 0) {
    console.error('\n❌ dist/ is missing required output:');
    for (const path of missingOutputs) {
      console.error(`   - ${path}`);
    }
  }

  const notFoundPath = join(distDir, '404.html');
  const homePath = join(distDir, 'index.html');
  const notFoundProblems =
    isNonEmptyFile(notFoundPath) && isNonEmptyFile(homePath)
      ? notFoundHeadProblems(readFileSync(notFoundPath, 'utf8'), readFileSync(homePath, 'utf8'))
      : [];
  if (notFoundProblems.length > 0) {
    console.error('\n❌ dist/404.html is not a not-found page:');
    for (const problem of notFoundProblems) {
      console.error(`   - ${problem}`);
    }
  }

  if (failures.length > 0 || missingOutputs.length > 0 || notFoundProblems.length > 0) {
    const reason =
      failures.length > 0
        ? failures.join(', ') + ' produced no dist.'
        : missingOutputs.length > 0
          ? 'dist/ layout is incomplete.'
          : 'dist/404.html has the home page\'s head.';
    console.error(`\n❌ Build failed: ${reason}`);
    process.exit(1);
  }

  if (intranet) {
    // ESCSUITE-608: no analytics runtime in any page, then the server configs,
    // read back before the build reports success.
    const analytics = analyticsRuntimeProblems(distDir);
    if (analytics.length > 0) {
      console.error(analyticsFailureMessage(analytics));
      process.exit(1);
    }
    // ESCSUITE-636: the user guide's links stay on this copy, never the hosted site.
    const docLinks = hostedDocLinkProblems(distDir);
    if (docLinks.length > 0) {
      console.error(`\n❌ Build failed: the intranet build's user guide links the hosted site:\n   - ${docLinks.join('\n   - ')}`);
      process.exit(1);
    }
    // ESCSUITE-641: a docs page shows its how-to video's transcript alone here.
    let videos;
    try {
      videos = releaseVideoProblems(distDir);
    } catch (error) {
      videos = [error.message];
    }
    if (videos.length > 0) {
      console.error(`\n❌ Build failed: the intranet build carries a how-to video from GitHub:\n   - ${videos.join('\n   - ')}`);
      process.exit(1);
    }
    console.log(`\n🔒 Writing dist-server/ (nginx, Caddy, Apache) from vercel.json and ${htmlFiles(distDir).length} built pages...`);
    let problems;
    try {
      problems = writeAndCheckServerConfigs(distDir, serverConfigDir, JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8')));
    } catch (error) {
      problems = [error.message];
    }
    if (problems.length > 0) {
      rmSync(serverConfigDir, { recursive: true, force: true });
      console.error(`\n❌ Build failed: the server configs would not serve what the hosted site does:\n   - ${problems.slice(0, 40).join('\n   - ')}`);
      process.exit(1);
    }
    console.log('\n✅ Build complete! Output in dist/ (no analytics) and dist-server/ (see docs/user/offline.md)\n');
    return;
  }

  // The hosted Content-Security-Policy (ESCSUITE-543): computed from the built
  // pages and handed to Vercel with them, then read back so a policy that would
  // block a page's own inline script never publishes.
  try {
    console.log('\n🔒 Writing .vercel/output with the per-route Content-Security-Policy...');
    for (const { name, files, hashes } of writeBuildOutput(distDir, buildOutputDir)) {
      console.log(`    ${name}: ${hashes.length} inline script hash(es) from ${files.length} page(s)`);
    }
    const problems = buildOutputProblems(buildOutputDir);
    if (problems.length > 0) throw new Error(problems.join('\n   - '));
  } catch (error) {
    removeBuildOutput(buildOutputDir);
    console.error(`\n❌ Build failed: the hosted Content-Security-Policy:\n   - ${error.message}`);
    process.exit(1);
  }

  console.log('\n✅ Build complete! Output in dist/ and .vercel/output/\n');
}

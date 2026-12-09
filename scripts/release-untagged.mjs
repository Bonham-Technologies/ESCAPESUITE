#!/usr/bin/env node
/**
 * Is this push to `main` the release PR's merge? (ESCSUITE-575)
 *
 * The Release workflow (`.github/workflows/release.yml`) refreshes the
 * "Version Packages" PR nightly and on demand, not on every push. On a push it
 * runs this script first:
 *
 *   node scripts/release-untagged.mjs --move-leftovers-to "$RUNNER_TEMP/leftover-changesets"
 *
 * It lists every workspace package whose current version has no
 * `<name>@<version>` git tag, counting only the packages `changeset git-tag`
 * would tag: never one in `.changeset/config.json`'s `ignore`, a private one
 * unless `privatePackages.tag` is true, or one with no version (the filter of
 * `@changesets/should-skip-package`, read from the config at run time). A tag
 * counts when it is local (the checkout fetches every tag) or on `origin`, as
 * `changeset git-tag` checks.
 *
 * - None: an ordinary merge. It writes `untagged=false` to $GITHUB_OUTPUT and
 *   the workflow skips `changesets/action`, so the release PR is not pushed.
 * - Some: the release PR has merged, even if "Update branch" pulled newer
 *   changesets into it. It writes `untagged=true` and moves those leftover
 *   `.changeset/*.md` files out of the runner's checkout (never README.md or
 *   config.json), so `changesets/action` finds no changesets and takes its
 *   publish path: tags and GitHub Releases. The files stay in the repository
 *   and go into the next refresh of the release PR.
 *
 * A scheduled or manual refresh runs it with `--fail-if-stranded` instead: it
 * moves nothing, and fails with an error annotation when an untagged version
 * sits under leftover changesets, since versioning those would bump past the
 * untagged version and it would never be tagged. The next push to `main`
 * publishes it (or re-run the failed push run of Release).
 *
 * `--root <dir>` points it at another checkout (the tests use it). Unit tests
 * in `scripts/release-untagged.test.mjs`.
 */
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '..');

// The files `@changesets/read` never reads as changesets.
const NOT_CHANGESETS = [/^README\.md$/i, 'AGENTS.md', 'CLAUDE.md', 'GEMINI.md'];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * A glob as a RegExp: `*` and `?` stay inside one path segment, `**` crosses
 * them, as picomatch reads them. Anything richer (braces, classes, extglobs)
 * throws, rather than silently matching differently from changesets.
 */
function globToRegExp(glob) {
  if (/[{}[\]()]/.test(glob) || /[@!+?*]\(/.test(glob)) {
    throw new Error(`release-untagged: unsupported glob "${glob}"; only *, ** and ? are handled`);
  }
  const source = glob
    .split(/(\*\*|\*|\?)/)
    .map((part) => (part === '**' ? '.*' : part === '*' ? '[^/]*' : part === '?' ? '[^/]' : escapeRegExp(part)))
    .join('');
  return new RegExp(`^${source}$`);
}

/** `@changesets/config`'s `globMatch`: names matching the patterns, `!pattern` excluding. */
function globMatch(names, patterns) {
  const matchers = patterns.map((pattern) => {
    const negated = pattern.startsWith('!');
    const re = globToRegExp(negated ? pattern.slice(1) : pattern);
    return { negated, matches: (name) => (negated ? !re.test(name) : re.test(name)) };
  });
  return names.filter((name) => {
    let passed = false;
    for (const matcher of matchers) {
      if (!passed) {
        if (!matcher.negated && matcher.matches(name)) passed = true;
      } else if (matcher.negated && !matcher.matches(name)) {
        passed = false;
      }
    }
    return passed;
  });
}

/** The `packages:` globs of `pnpm-workspace.yaml`. */
export function readWorkspaceGlobs(root) {
  const lines = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8').split(/\r?\n/);
  const start = lines.findIndex((line) => /^packages:\s*(#.*)?$/.test(line));
  if (start < 0) throw new Error('release-untagged: pnpm-workspace.yaml has no packages: list');
  const globs = [];
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    const item = line.replace(/\s+#.*$/, '').match(/^\s+-\s+(.+?)\s*$/);
    if (item) globs.push(item[1].replace(/^(['"])(.*)\1$/, '$2'));
  }
  return globs;
}

/**
 * Every workspace package under the globs, as `{ dir, name, version, private }`.
 * The root package is not a workspace package (as `@manypkg/get-packages`
 * returns it), so it never counts.
 */
export function readWorkspacePackages(root, globs = readWorkspaceGlobs(root)) {
  const include = globs.filter((glob) => !glob.startsWith('!'));
  const exclude = globs.filter((glob) => glob.startsWith('!')).map((glob) => globToRegExp(glob.slice(1).replace(/\/$/, '')));
  const dirs = new Set();
  for (const glob of include) {
    const pattern = glob.replace(/\/$/, '');
    if (pattern.includes('**')) throw new Error(`release-untagged: unsupported workspace glob "${glob}"`);
    // Expand one segment at a time, so `apps/*` lists apps' subdirectories.
    let found = [''];
    for (const segment of pattern.split('/')) {
      const re = globToRegExp(segment);
      found = found.flatMap((base) => {
        const parent = join(root, base);
        if (!existsSync(parent) || !statSync(parent).isDirectory()) return [];
        if (!/[*?]/.test(segment)) return existsSync(join(parent, segment)) ? [join(base, segment)] : [];
        return readdirSync(parent, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && entry.name !== 'node_modules' && re.test(entry.name))
          .map((entry) => join(base, entry.name));
      });
    }
    for (const dir of found) dirs.add(dir);
  }
  return [...dirs]
    .filter((dir) => dir !== '' && !exclude.some((re) => re.test(dir)))
    .filter((dir) => existsSync(join(root, dir, 'package.json')))
    .sort()
    .map((dir) => {
      const json = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8'));
      // Truthy, as `@changesets/should-skip-package` reads `packageJson.private`.
      return { dir, name: json.name, version: json.version, private: Boolean(json.private) };
    });
}

/**
 * `.changeset/config.json`'s tag settings, normalised as `@changesets/config`
 * does: `ignore` globs matched against `packageNames`, and
 * `privatePackages.tag` false unless set (`privatePackages: true` sets both).
 */
export function readChangesetConfig(root, packageNames) {
  const written = JSON.parse(readFileSync(join(root, '.changeset', 'config.json'), 'utf8'));
  const privatePackages = written.privatePackages;
  const privatePackagesTag =
    typeof privatePackages === 'object' && privatePackages !== null
      ? privatePackages.tag ?? false
      : privatePackages ?? false;
  return {
    ignore: written.ignore == null ? [] : globMatch(packageNames, written.ignore),
    privatePackagesTag: privatePackagesTag === true,
  };
}

/** `changeset git-tag`'s filter (`@changesets/should-skip-package`, negated). */
export function countsForTag(pkg, { ignore, privatePackagesTag }) {
  if (ignore.includes(pkg.name)) return false;
  if (pkg.private && !privatePackagesTag) return false;
  return Boolean(pkg.version);
}

/**
 * The counted packages whose `<name>@<version>` is not in `tags`, as
 * `{ name, version, tag }`. `hasRemoteTag(tag)` is asked about each one
 * missing from `tags`, as `changeset git-tag` checks `origin` too.
 */
export function untaggedPackages(root, tags, hasRemoteTag = () => false) {
  const known = tags instanceof Set ? tags : new Set(tags);
  const packages = readWorkspacePackages(root);
  const config = readChangesetConfig(root, packages.map((pkg) => pkg.name));
  return packages
    .filter((pkg) => countsForTag(pkg, config))
    .map((pkg) => ({ name: pkg.name, version: pkg.version, tag: `${pkg.name}@${pkg.version}` }))
    .filter(({ tag }) => !known.has(tag) && !hasRemoteTag(tag));
}

/**
 * The files `changesets/action` would read as changesets, relative to
 * `.changeset/`: `*.md` there and in `pre/` (where pre mode keeps the ones it
 * has versioned), as `@changesets/read` lists them, filtered by base name.
 */
export function leftoverChangesets(root) {
  const dir = join(root, '.changeset');
  if (!existsSync(dir)) return [];
  const pre = join(dir, 'pre');
  const files = [
    ...readdirSync(dir),
    ...(existsSync(pre) && statSync(pre).isDirectory() ? readdirSync(pre).map((name) => `pre/${name}`) : []),
  ];
  return files
    .filter((file) => {
      const name = file.split('/').pop();
      if (name.startsWith('.') || !name.endsWith('.md')) return false;
      return !NOT_CHANGESETS.some((rule) => (typeof rule === 'string' ? rule === name : rule.test(name)));
    })
    .sort();
}

/** Moves the leftover changesets into `destination`; returns their names. */
export function moveLeftoverChangesets(root, destination) {
  const names = leftoverChangesets(root);
  if (names.length === 0) return names;
  for (const name of names) {
    mkdirSync(dirname(join(destination, name)), { recursive: true });
    renameSync(join(root, '.changeset', name), join(destination, name));
  }
  return names;
}

function git(root, args) {
  return spawnSync('git', args, { cwd: root, encoding: 'utf8', timeout: 60_000 });
}

function localTags(root) {
  const result = git(root, ['tag']);
  if (result.status !== 0) throw new Error(`release-untagged: git tag failed: ${result.stderr}`);
  return new Set(result.stdout.split('\n').map((tag) => tag.trim()).filter(Boolean));
}

/** `@changesets/git`'s `remoteTagExists`: any output from ls-remote means yes. */
function remoteTagExists(root, tag) {
  return Boolean(git(root, ['ls-remote', '--tags', 'origin', `refs/tags/${tag}`]).stdout?.trim());
}

function parseArgs(argv) {
  const options = { root: REPO_ROOT, moveTo: null, failIfStranded: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--root') options.root = argv[++i];
    else if (arg === '--move-leftovers-to') options.moveTo = argv[++i];
    else if (arg === '--fail-if-stranded') options.failIfStranded = true;
    else throw new Error(`release-untagged: unknown argument ${arg}`);
    if (options.root === undefined || options.moveTo === undefined) {
      throw new Error(`release-untagged: ${arg} needs a value`);
    }
  }
  return options;
}

function main(argv) {
  const options = parseArgs(argv);
  const untagged = untaggedPackages(options.root, localTags(options.root), (tag) =>
    remoteTagExists(options.root, tag)
  );
  const leftovers = leftoverChangesets(options.root);

  if (untagged.length === 0) {
    console.log('Every released package version has its tag: an ordinary merge, the release PR is left alone.');
  } else {
    console.log(`Package versions with no tag yet (the release PR's merge):\n${untagged.map((pkg) => `- ${pkg.tag}`).join('\n')}`);
  }
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `untagged=${untagged.length > 0}\n`);
  }
  if (untagged.length === 0) return 0;

  if (options.moveTo) {
    const moved = moveLeftoverChangesets(options.root, options.moveTo);
    console.log(
      moved.length === 0
        ? 'No leftover changesets: changesets/action publishes.'
        : `Moved ${moved.length} leftover changeset(s) aside for this run only, so changesets/action publishes; ` +
            `the next refresh of the release PR versions them:\n${moved.map((name) => `- ${name}`).join('\n')}`
    );
  } else if (options.failIfStranded && leftovers.length > 0) {
    console.log(
      `::error title=Release left untagged::${untagged.map((pkg) => pkg.tag).join(', ')} ` +
        `${untagged.length === 1 ? 'has' : 'have'} no tag, and ${leftovers.length} changeset(s) are waiting, so ` +
        'refreshing the release PR now would version past ' +
        `${untagged.length === 1 ? 'it' : 'them'} and never tag ${untagged.length === 1 ? 'it' : 'them'}. ` +
        'Re-run the failed Release run for the last push to main (or merge anything to main): a push run publishes ' +
        'the untagged versions first. Then run this workflow again.'
    );
    return 1;
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  process.exitCode = main(process.argv.slice(2));
}

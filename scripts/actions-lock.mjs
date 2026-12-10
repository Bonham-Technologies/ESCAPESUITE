/**
 * What `.github/workflows/actions.lock` pins (BORG-198, checklist GA-9).
 *
 * `gh actions-lock` records each action's commit in the lockfile and leaves
 * the version tag in the workflow's `uses:` line; GitHub then runs the locked
 * commit for every workflow the lockfile lists. So an external action counts
 * as pinned when its ref is a full commit SHA, or when the lockfile lists that
 * exact `owner/repo@ref` for that workflow and locks it to a commit. A tag the
 * lockfile does not list, a ref listed without a commit, a ref locked only for
 * another workflow, a `docker://` ref, and any tag when there is no lockfile
 * are not pinned.
 *
 * The lockfile is machine-written YAML in one fixed layout: a top-level
 * `workflows:` mapping of workflow path to a list of `owner/repo@ref`, and
 * `dependencies:` mapping each `owner/repo@ref` to its `ref:` and
 * `commit: 'sha1-<40 hex>'`. It is read as text, so no YAML parser is needed.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const LOCKFILE = '.github/workflows/actions.lock';
const SHA = /^[0-9a-f]{40}$/;
const TOP_KEY = /^["']?([\w-]+)["']?:/;
const ENTRY = /^( +)["']?([^"']+?)["']?:\s*$/;
const ITEM = /^ +-\s+["']?([^"'\s]+)["']?\s*$/;
const COMMIT = /^ +commit:\s*["']?sha1-[0-9a-f]{40}["']?\s*$/;

/**
 * Each workflow's locked refs from the lockfile's text: the `owner/repo@ref`s
 * its `workflows:` entry lists whose `dependencies:` entry has a `sha1-`
 * commit, keyed by the workflow's file name (`ci.yml`). Null or empty text
 * locks nothing.
 * @param {string | null} text
 * @returns {Map<string, Set<string>>}
 */
export function parseActionsLock(text) {
  const listed = new Map();
  const committed = new Set();
  let section = null;
  let key = null;
  for (const raw of (text ?? '').split('\n')) {
    const line = raw.trimEnd();
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (!/^\s/.test(line)) {
      section = line.match(TOP_KEY)?.[1] ?? null;
      key = null;
      continue;
    }
    const entry = line.match(ENTRY);
    if (entry && entry[1].length <= 4 && (section === 'workflows' || section === 'dependencies')) {
      key = entry[2];
      continue;
    }
    const item = line.match(ITEM);
    if (section === 'workflows' && key && item) {
      if (!listed.has(key)) listed.set(key, new Set());
      listed.get(key).add(item[1]);
    } else if (section === 'dependencies' && key && COMMIT.test(line)) {
      committed.add(key);
    }
  }
  const locked = new Map();
  for (const [path, refs] of listed) {
    const name = path.split('/').pop();
    locked.set(name, new Set([...refs].filter((ref) => committed.has(ref))));
  }
  return locked;
}

/** The repository's committed lockfile, parsed; an empty map when there is none. */
export function readActionsLock(repoRoot) {
  const path = join(repoRoot, LOCKFILE);
  return parseActionsLock(existsSync(path) ? readFileSync(path, 'utf8') : null);
}

/**
 * Whether `uses` (an `owner/repo@ref`) in the workflow file `workflow`
 * (`ci.yml`) is pinned: by a full commit SHA, or by the lockfile.
 * @param {Map<string, Set<string>>} lock
 */
export function isPinned(lock, workflow, uses) {
  if (uses.startsWith('docker://')) return false;
  const at = uses.lastIndexOf('@');
  if (at <= 0) return false;
  return SHA.test(uses.slice(at + 1)) || (lock.get(workflow)?.has(uses) ?? false);
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

/**
 * A pattern for a `uses:` of `action` (`actions/checkout`) in `workflow` that
 * is pinned: a full commit SHA, or a ref the lockfile locks for that workflow.
 * @param {Map<string, Set<string>>} lock
 * @param {string} [flags]
 */
export function pinnedUses(lock, workflow, action, flags = '') {
  const prefix = `${action}@`;
  const locked = [...(lock.get(workflow) ?? [])]
    .filter((uses) => uses.startsWith(prefix))
    .map((uses) => escape(uses.slice(prefix.length)));
  const refs = ['[0-9a-f]{40}', ...locked].join('|');
  return new RegExp(`uses:\\s*${escape(action)}@(?:${refs})(?=[\\s'"#]|$)`, flags);
}

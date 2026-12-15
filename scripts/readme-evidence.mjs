/**
 * Checks the README's "How we know it works" section (ESCSUITE-532) against
 * the repo, so what it tells visitors can't go stale:
 *
 * - the Nightly workflow badge sits on its own line directly after the CI badge;
 * - the section is short (at most MAX_SECTION_LINES lines) and links the
 *   network-silence spec, the journey specs, the coverage policy and the hub's
 *   Known limitations page;
 * - every repo-relative link in the section points at a file or directory
 *   that exists;
 * - every number in the section's text is a coverage floor ("N% line
 *   coverage", "N% branch coverage") equal to the lowest such floor across
 *   the packages' vitest configs. Any other number fails, so quoting a new
 *   one means teaching this check where it comes from.
 *
 * `readmeEvidenceProblems` returns a list of problems (empty when all is
 * well); `scripts/readme-evidence.test.mjs` runs it on the real README and on
 * broken copies. Node's built-in runner, no dependencies: `pnpm test:scripts`.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const SECTION_HEADING = '## How we know it works';
export const MAX_SECTION_LINES = 15;

const REPO_URL = 'https://github.com/Bonham-Technologies/ESCAPESUITE';
const CI_BADGE = `[![CI](${REPO_URL}/actions/workflows/ci.yml/badge.svg)](${REPO_URL}/actions/workflows/ci.yml)`;
export const NIGHTLY_BADGE = `[![Nightly](${REPO_URL}/actions/workflows/nightly.yml/badge.svg)](${REPO_URL}/actions/workflows/nightly.yml)`;

/** Links the section must carry: repo-relative paths, plus the hub page. */
export const REQUIRED_LINKS = [
  'apps/e2e/tests/production/network-silence.spec.ts',
  'apps/e2e/tests/journeys/',
  'docs/reference/coverage-policy.md',
  'https://escapesuite.tech/limitations',
];

/** "<metric word> coverage" in the README → the vitest threshold key. */
const COVERAGE_WORDS = { line: 'lines', statement: 'statements', branch: 'branches', function: 'functions' };
const CONFIG_NAMES = ['vitest.config.ts', 'vite.config.ts'];
const WORKSPACE_DIRS = ['apps', 'packages', 'services'];

/** The section's lines, from its heading up to the next `## ` heading, trailing blanks dropped. */
export function sectionLines(readme) {
  const lines = readme.split('\n');
  const start = lines.indexOf(SECTION_HEADING);
  if (start === -1) return null;
  let end = lines.findIndex((line, i) => i > start && line.startsWith('## '));
  if (end === -1) end = lines.length;
  const section = lines.slice(start, end);
  while (section.length > 0 && section.at(-1).trim() === '') section.pop();
  return section;
}

/** Each Markdown link target `[text](target)` in `text`, without a `#fragment`. */
export function linkTargets(text) {
  return [...text.matchAll(/\]\(([^)\s]+)\)/g)].map((m) => m[1]);
}

/**
 * Coverage thresholds of every workspace package that has a `test:coverage`
 * script, read from the `thresholds` block of its vitest (or vite) config.
 */
export function coverageThresholds(root) {
  const result = [];
  for (const parent of WORKSPACE_DIRS) {
    const parentDir = join(root, parent);
    if (!existsSync(parentDir)) continue;
    for (const name of readdirSync(parentDir).sort()) {
      const dir = join(parentDir, name);
      const pkgPath = join(dir, 'package.json');
      if (!existsSync(pkgPath)) continue;
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (!pkg.scripts?.['test:coverage']) continue;
      const thresholds = configThresholds(dir);
      if (!thresholds) throw new Error(`${parent}/${name}: has test:coverage but no coverage.thresholds in its config`);
      result.push({ dir: `${parent}/${name}`, thresholds });
    }
  }
  return result;
}

function configThresholds(dir) {
  for (const configName of CONFIG_NAMES) {
    const path = join(dir, configName);
    if (!existsSync(path)) continue;
    const thresholds = thresholdsFromConfig(readFileSync(path, 'utf8'));
    if (thresholds) return thresholds;
  }
  return null;
}

/**
 * The `thresholds: { … }` block of a vitest (or vite) config's text as
 * `{ lines, statements, branches, functions }`, or null when it has none.
 * Also used by `scripts/how-it-is-built.mjs`, which reads configs from a commit.
 */
export function thresholdsFromConfig(text) {
  const block = text.match(/thresholds:\s*\{([^}]*)\}/);
  if (!block) return null;
  return Object.fromEntries(
    [...block[1].matchAll(/(lines|statements|branches|functions):\s*(\d+(?:\.\d+)?)/g)].map((m) => [m[1], Number(m[2])]),
  );
}

/** The config file names `coverageThresholds` reads, in order of preference. */
export { CONFIG_NAMES };

/** Problems with the README's badge line and evidence section; empty when all is well. */
export function readmeEvidenceProblems(readme, root) {
  const problems = [];
  const lines = readme.split('\n');

  const ciIndex = lines.indexOf(CI_BADGE);
  if (ciIndex === -1) problems.push('the CI badge line is missing');
  else if (lines[ciIndex + 1] !== NIGHTLY_BADGE) problems.push('the line after the CI badge is not the Nightly badge');
  if (lines.filter((line) => line === NIGHTLY_BADGE).length > 1) problems.push('the Nightly badge appears more than once');
  if (!existsSync(join(root, '.github/workflows/nightly.yml'))) problems.push('.github/workflows/nightly.yml does not exist');

  const section = sectionLines(readme);
  if (!section) return [...problems, `no "${SECTION_HEADING}" section`];
  if (section.length > MAX_SECTION_LINES) {
    problems.push(`the section is ${section.length} lines long; at most ${MAX_SECTION_LINES}`);
  }
  const text = section.join('\n');

  const targets = linkTargets(text);
  for (const required of REQUIRED_LINKS) {
    if (!targets.includes(required)) problems.push(`the section does not link ${required}`);
  }
  for (const target of targets) {
    if (/^[a-z]+:/i.test(target) || target.startsWith('#')) continue;
    const path = target.split('#')[0];
    if (!existsSync(join(root, path))) problems.push(`link target ${target} does not exist`);
  }

  // The hub page the section links must be a real hub route.
  const routes = readFileSync(join(root, 'apps/plan/src/routes.ts'), 'utf8');
  if (!/path:\s*'limitations'/.test(routes)) problems.push('/limitations is not a route in apps/plan/src/routes.ts');

  // Every number in the prose (link targets and the heading aside) must be a checked coverage floor.
  const prose = section.slice(1).join('\n').replace(/\]\([^)]*\)/g, ']');
  const thresholds = coverageThresholds(root);
  const checked = new Set();
  for (const m of prose.matchAll(/(\d+(?:\.\d+)?)% (line|statement|branch|function) coverage/g)) {
    const key = COVERAGE_WORDS[m[2]];
    const lowest = Math.min(...thresholds.map((t) => t.thresholds[key]));
    if (Number(m[1]) !== lowest) {
      problems.push(`"${m[0]}" does not match the lowest ${key} floor across packages (${lowest}%)`);
    }
    checked.add(m.index);
  }
  for (const m of prose.matchAll(/\d+(?:[.,]\d+)*/g)) {
    if (!checked.has(m.index)) problems.push(`the number "${m[0]}" is not checked against a source`);
  }

  return problems;
}

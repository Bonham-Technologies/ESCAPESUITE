/**
 * Renders and checks docs/ACCESSIBILITY-CONFORMANCE.md (ESCSUITE-655), the
 * self-assessed accessibility conformance report, from one OpenACR file per
 * product in docs/accessibility/. Edit the YAML, never the Markdown, then run
 *
 *   node scripts/accessibility-conformance.mjs --write
 *
 * With no flag it prints the problems it finds and exits 1 if there are any.
 * `scripts/accessibility-conformance.test.mjs` runs the same checks in CI.
 *
 * Buyers rely on the report, so a wrong "Supports" is the worst outcome and
 * "Not evaluated" is the answer in doubt. Each row's OpenACR `notes` hold a
 * remark, then one line per file:
 *
 *   The skip link is the first Tab stop.
 *   Evidence: apps/e2e/tests/some.spec.ts :: the title of a test in it
 *   Evidence: apps/plan/src/Some.tsx
 *
 * A "Not evaluated" row lists `Related:` files instead: where to look, not
 * proof. A row read after the commit the report names, because a later change
 * altered it, says when, in UTC: `Read: 2026-12-26`. The check notices a missing
 * date only when the row names a file or test the commit does not have. A row
 * reworded over files that were already there needs its date added by hand. The
 * rules `reportProblems` holds:
 *
 * - every row of the catalog's WCAG Level A and AA and Section 508 Chapters 5
 *   and 6 is there once, at one of four levels;
 * - every file exists, and every test title is a live test in its file, both
 *   now and at the commit the report names, unless the row has a `Read:` date;
 * - "Supports" and "Partially supports" name a test. The exceptions are
 *   "Supports" remarks that start "No such content:" (WCAG rows), "Does not
 *   apply:" (504 and 602 to 603 rows) or "Always satisfied:" (4.1.1), which
 *   name the file that shows it and are counted apart;
 * - the MANUAL_ONLY rows never claim support, in whole or in part;
 * - axe is not cited for what its runs did not check;
 * - CRAFT and ARTIST play the user's own media, so their rows on recorded media
 *   (USER_MEDIA) cannot say "No such content:";
 * - "No such content:" fails when the source gains such content (ABSENT), and
 *   the hub's media rows do when docs/user/videos.json lists a video. Those rows
 *   are searched whatever their remark says, since they still claim that nothing
 *   on the hub plays or moves by itself.
 */
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { TEST_FILE, git, isShallow, resolveCommit } from './how-it-is-built.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const REPORT_PATH = 'docs/ACCESSIBILITY-CONFORMANCE.md';
const VIDEOS_PATH = 'docs/user/videos.json';

/** Criterion numbers and names, taken from GSA's OpenACR catalog; the file names its source and licence. */
export const CATALOG = JSON.parse(readFileSync(new URL('./accessibility-catalog.json', import.meta.url), 'utf8'));

export const PRODUCTS = ['hub', 'craft', 'artist', 'player'].map((id) => ({
  id,
  file: `docs/accessibility/${id}.openacr.yaml`,
}));

/** OpenACR's level ids, as the report words them. "Not applicable" is left out on purpose. */
export const LEVELS = {
  supports: 'Supports',
  'partially-supports': 'Partially supports',
  'does-not-support': 'Does not support',
  'not-evaluated': 'Not evaluated',
};

const catalogNums = CATALOG.chapters.flatMap((c) => c.criteria.map(([num]) => num));

/**
 * Rows only a person with a screen reader can settle. Reviewed by hand: taking
 * one off needs a manual pass on record. A row here may say "Does not support"
 * when the source already shows a failure, never that anything passes.
 */
export const MANUAL_ONLY = new Set([
  '1.1.1', '1.3.1', '1.3.2', '1.3.3', '2.4.3', '2.4.4', '2.4.6', '3.3.1', '3.3.2', '4.1.2', '4.1.3',
  ...catalogNums.filter((num) => num.startsWith('502.3.')),
]);

/** The OpenACR component a chapter's rows answer for. */
const COMPONENT = {
  success_criteria_level_a: 'web',
  success_criteria_level_aa: 'web',
  software: 'none',
  support_documentation_and_services: 'none',
};
const CHAPTER_TITLES = {
  success_criteria_level_a: 'WCAG 2.x Level A',
  success_criteria_level_aa: 'WCAG 2.x Level AA',
  software: 'Section 508 Chapter 5: Software',
  support_documentation_and_services: 'Section 508 Chapter 6: Support documentation and services',
};
const LEFT_OUT = ['success_criteria_level_aaa', 'functional_performance_criteria', 'hardware'];

/** "Supports" by absence: the remark's opening words, and the rows that may use them. */
const ABSENCE = [
  ['No such content:', (num) => /^[1-4]\./.test(num) && num !== '4.1.1'],
  ['Does not apply:', (num) => /^(504|60[23])\./.test(num)],
  ['Always satisfied:', (num) => num === '4.1.1'],
];
const absenceOf = (remark) => ABSENCE.find(([prefix]) => remark.startsWith(prefix));

/** Hub rows that rest on the docs carrying no video (docs/user/videos.json). */
const HUB_MEDIA = new Set(['1.2.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.4.2', '2.2.2', '2.3.1']);

/** Recorded-media rows CRAFT and ARTIST cannot settle by absence: both play the user's own media, with sound. */
const USER_MEDIA = new Set(['1.2.1', '1.2.2', '1.2.3', '1.2.5']);

/**
 * What must stay out of a product's source while its row says "No such
 * content:". A plain text search: it can cry wolf, and then the row is
 * reviewed.
 */
const src = { hub: 'apps/plan/src', craft: 'apps/craft/src', artist: 'apps/artist/src', player: 'apps/artist/src/core/playerPage.ts' };
const ABSENT = [
  [['1.3.5', '3.3.8'], /type=["'](?:password|email|tel)["']|autocomplete=/i],
  [['2.1.4'], /keydown|keyup|keypress|onKey|accesskey/i],
  [['2.2.1'], /setTimeout|setInterval|http-equiv="refresh/i],
  [['1.4.2', '2.2.2', '2.3.1'], /autoplay[=\s>]|@keyframes|animation:|requestAnimationFrame|<marquee/i],
  [['2.5.1', '2.5.7'], /onPointer|onTouch|onMouse|onDrag|draggable|pointerdown|mousedown|touchstart/i],
  [['2.5.4'], /devicemotion|deviceorientation/i],
  [['3.3.3', '3.3.4', '3.3.7'], /<form|<input|<textarea/i],
];

/** The products' rows, in the catalog's chapter order: `{ num, chapter, component, adherence }`. */
export function rowsOf(doc) {
  return CATALOG.chapters.flatMap(({ id }) =>
    (doc.chapters?.[id]?.criteria ?? []).map((c) => ({
      num: c.num,
      chapter: id,
      component: c.components?.[0]?.name,
      components: c.components?.length ?? 0,
      adherence: c.components?.[0]?.adherence ?? {},
    })),
  );
}

export function loadReports(root = repoRoot) {
  return PRODUCTS.map(({ id, file }) => ({ id, file, doc: parse(readFileSync(join(root, file), 'utf8')) }));
}

/** The commit a report was read from, as its notes name it. */
const commitOf = (doc) => doc.notes?.match(/as of commit ([0-9a-f]{8})\b/)?.[1];

/**
 * What the repository held at `rev`: `has(path)` for a file or a folder, and
 * `read(path)`. False for a commit it does not have, and null in a shallow
 * clone, where it cannot be told (CI's is whole). Each is read once, because
 * every row asks for the same one.
 */
const snapshots = new Map();
function snapshotAt(root, rev) {
  const key = `${root}\0${rev}`;
  if (!snapshots.has(key)) snapshots.set(key, takeSnapshot(root, rev));
  return snapshots.get(key);
}

function takeSnapshot(root, rev) {
  if (!existsSync(join(root, '.git')) || isShallow(root)) return null;
  const commit = resolveCommit(root, rev);
  if (!commit) return false;
  const paths = new Set();
  for (const file of git(root, ['ls-tree', '-r', '--name-only', '-z', commit]).split('\0').filter(Boolean)) {
    for (let path = file; path !== '.'; path = dirname(path)) paths.add(path);
  }
  const texts = new Map();
  const read = (path) => texts.get(path) ?? texts.set(path, git(root, ['show', `${commit}:${path}`])).get(path);
  return { has: (path) => paths.has(path), read };
}

/** A row's `notes`: the remark, the files (with a test title, or not) its lines name, and the date of its own it gives. */
export function parseNotes(notes = '') {
  const parsed = { remark: [], evidence: [], related: [], read: undefined };
  for (const line of notes.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const file = line.match(/^(Evidence|Related): (\S+)(?: :: (.+))?$/);
    const read = line.match(/^Read: (.+)$/);
    if (file) parsed[file[1].toLowerCase()].push({ path: file[2], title: file[3] });
    else if (read) parsed.read = read[1];
    else parsed.remark.push(line);
  }
  return { ...parsed, remark: parsed.remark.join(' ') };
}

/** Whether `source` holds a live `test('title'` or `it('title'`: not skipped, not commented out, not a group. */
export function hasTest(source, title) {
  const calls = source.matchAll(/^[ \t]*(?:test|it)\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/gm);
  return [...calls].some(([, single, double, template]) => (single ?? double ?? template).replace(/\\(.)/g, '$1') === title);
}

/** Source files under `path` (a file or a directory), tests left out. */
function sourceFiles(root, path) {
  if (statSync(join(root, path)).isFile()) return [path];
  return readdirSync(join(root, path), { recursive: true })
    .map((name) => `${path}/${String(name).split('\\').join('/')}`)
    .filter((name) => /\.(?:tsx?|css|html)$/.test(name) && !TEST_FILE.test(name) && !/\/test\//.test(name));
}

function headProblems({ id, doc }, root) {
  const problems = [];
  const need = (ok, what) => ok || problems.push(`${id}: ${what}`);
  need(doc.title, 'title is missing');
  need(doc.product?.name, 'product.name is missing');
  need(/^\d+\.\d+\.\d+$/.test(doc.product?.version ?? ''), 'product.version should be the version read');
  need(doc.author?.email, 'author.email is missing');
  need(/^\d{4}-\d\d-\d\d$/.test(doc.report_date ?? ''), 'report_date should be a YYYY-MM-DD date');
  need(isDay(doc.last_modified_date ?? ''), 'last_modified_date should be a YYYY-MM-DD date');
  need(doc.catalog === CATALOG.catalog, `catalog should be ${CATALOG.catalog}`);
  need(/self-assessed/i.test(doc.notes ?? ''), 'notes should say the report is self-assessed');
  const commit = commitOf(doc);
  need(commit, 'notes should say "as of commit" and which');
  need(!commit || snapshotAt(root, commit) !== false, `commit ${commit} is not in this repository`);
  for (const chapter of LEFT_OUT) {
    const { disabled, notes } = doc.chapters?.[chapter] ?? {};
    need(disabled === true && notes, `${chapter} should be disabled, with notes saying why`);
  }
  return problems;
}

function coverageProblems({ id, doc }) {
  const problems = [];
  for (const { id: chapter, criteria } of CATALOG.chapters) {
    const wanted = criteria.map(([num]) => num);
    const found = (doc.chapters?.[chapter]?.criteria ?? []).map((c) => c.num);
    for (const num of wanted) {
      const times = found.filter((n) => n === num).length;
      if (times === 0) problems.push(`${id}: ${num} is missing`);
      if (times > 1) problems.push(`${id}: ${num} appears ${times} times`);
    }
    for (const num of found) if (!wanted.includes(num)) problems.push(`${id}: ${num} is not a row of ${chapter}`);
  }
  return problems;
}

/** Whether `text` is a real calendar day, as YYYY-MM-DD. */
const isDay = (text) => /^\d{4}-\d\d-\d\d$/.test(text) && !Number.isNaN(Date.parse(text)) && new Date(text).toISOString().startsWith(text);

function rowProblems({ id: product, doc }, row, root, videos) {
  const { num, adherence } = row;
  const { level, notes } = adherence;
  const { remark, evidence, related, read } = parseNotes(notes);
  const problems = [];
  const fail = (what) => problems.push(`${product} ${num}: ${what}`);

  if (row.component !== COMPONENT[row.chapter] || row.components !== 1) fail(`should have the one component "${COMPONENT[row.chapter]}"`);
  if (!Object.hasOwn(LEVELS, level)) fail(`level "${level}" is not one of ${Object.keys(LEVELS).join(', ')}`);
  if (!remark) fail('no remark');

  // The files.
  const files = [...evidence, ...related];
  if (files.length === 0) fail('names no file');
  if (level === 'not-evaluated' && evidence.length) fail('a Not evaluated row lists "Related:" files, not "Evidence:"');
  if (level !== 'not-evaluated' && related.length) fail('only a Not evaluated row lists "Related:" files');
  for (const { path, title } of files) {
    if (path.startsWith('/') || path.split('/').includes('..')) fail(`${path} is not a repository path`);
    else if (!existsSync(join(root, path))) fail(`${path} does not exist`);
    else if (title && !TEST_FILE.test(path)) fail(`${path} is not a test file`);
    else if (title && !hasTest(readFileSync(join(root, path), 'utf8'), title)) fail(`no test titled "${title}" in ${path}`);
  }

  // When it was read: at the commit the report names, where its files must be too, or on a later day it gives.
  if (read !== undefined) {
    if (!isDay(read) || read < doc.report_date || read > doc.last_modified_date) {
      fail(`"Read: ${read}" should be a YYYY-MM-DD date, from report_date to last_modified_date`);
    }
  } else {
    const commit = commitOf(doc);
    const then = commit && snapshotAt(root, commit);
    for (const { path, title } of then ? files : []) {
      const there = then.has(path) && (!title || hasTest(then.read(path), title));
      if (!there) fail(`${title ? `the test "${title}"` : path} is not in commit ${commit}, which the report names: read the row again, then add "Read:" and the date`);
    }
  }

  // The claim.
  const claims = level === 'supports' || level === 'partially-supports';
  const absence = absenceOf(remark);
  if (claims && MANUAL_ONLY.has(num)) fail(`only a manual screen-reader pass can settle it, so it cannot say ${LEVELS[level]}`);
  if (absence && level !== 'supports') fail(`"${absence[0]}" goes with Supports alone`);
  const byAbsence = level === 'supports' && absence?.[1](num);
  if (claims && !byAbsence && !evidence.some((e) => e.title)) fail(`says ${LEVELS[level]} but names no test`);

  // axe, and only for what it checked.
  if (claims) {
    const audits = evidence.filter((e) => /\baxe\b/.test(e.title ?? ''));
    if (audits.length && (/^2\.5\./.test(num) || ['1.4.11', '2.4.11'].includes(num))) fail('an axe audit does not check it');
    if (product === 'artist' && num === '1.4.3') {
      if (audits.length) fail("cites an axe audit: the editor's axe audits turn color-contrast off");
      if (level === 'supports') fail('at most Partially supports: the contrast tests leave the canvas out');
    }
    if (product === 'player' && evidence.some((e) => e.path.includes('/tests/accessibility/'))) {
      fail('cites an accessibility spec, which never opens the player page');
    }
  }

  // Absence that stopped being true.
  const absent = remark.startsWith('No such content:');
  const hubMedia = product === 'hub' && HUB_MEDIA.has(num);
  if (level === 'supports' && (absent || hubMedia)) {
    if (absent && ['craft', 'artist'].includes(product) && USER_MEDIA.has(num)) fail('"No such content:" but the app plays the user\'s own media');
    if (absent && hubMedia && videos.length) fail(`${VIDEOS_PATH} lists a video, so review this row`);
    for (const [nums, pattern] of ABSENT) {
      if (!nums.includes(num)) continue;
      const file = sourceFiles(root, src[product]).find((f) => pattern.test(readFileSync(join(root, f), 'utf8')));
      if (file) fail(`${absent ? '"No such content:"' : 'claims nothing plays or moves by itself,'} but ${file} has ${pattern}`);
    }
  }
  return problems;
}

/** A how-to video as the hub's notes name it: its id and the release its file is on. */
const videoName = (video) => `${video.id} (${video.src?.match(/\/download\/([^/]+)\//)?.[1]})`;

/**
 * The hub's media rows describe the videos somebody watched, so the hub's notes
 * name them. A video added, removed or remade (a new release) means those rows
 * need reading again, even though each still reads well on its own.
 */
function videoReviewProblems(report, videos) {
  const reviewed = report.doc.notes?.match(/The how-to videos reviewed are ([^.]+)\./)?.[1].split(', ') ?? [];
  const published = videos.map(videoName);
  if (reviewed.toSorted().join() === published.toSorted().join()) return [];
  return [
    `hub notes: the media rows were read for ${reviewed.join(', ') || 'no how-to video'}, but ${VIDEOS_PATH} lists ${published.join(', ') || 'none'}. Read rows ${[...HUB_MEDIA].join(', ')} again, then name the videos after "The how-to videos reviewed are"`,
  ];
}

/** Everything wrong with the reports. `videos` stands in for docs/user/videos.json's list. */
export function reportProblems(reports, root = repoRoot, { videos } = {}) {
  const published = videos ?? JSON.parse(readFileSync(join(root, VIDEOS_PATH), 'utf8')).videos;
  const problems = reports.flatMap((report) => [
    ...headProblems(report, root),
    ...coverageProblems(report),
    ...(report.id === 'hub' ? videoReviewProblems(report, published) : []),
    ...rowsOf(report.doc).flatMap((row) => rowProblems(report, row, root, published)),
  ]);
  for (const [name, get] of [
    ['report_date', (d) => d.report_date],
    ['the commit', commitOf],
  ]) {
    if (new Set(reports.map((r) => get(r.doc))).size > 1) problems.push(`${name} differs between the products' files`);
  }
  return problems;
}

// -------------------------------------------------------------- rendering

const nameOf = Object.fromEntries(CATALOG.chapters.flatMap((c) => c.criteria));
const cell = (text) => text.replace(/[\\|]/g, '\\$&').replace(/</g, '&lt;');
const fileLink = ({ path, title }) => `[\`${path}\`](../${path})${title ? `: "${cell(title)}"` : ''}`;
/** A row's remark, with the day it was read when that is later than the report. */
const remarkCell = ({ remark, read }) => `${cell(remark)}${read ? ` (Read on ${read}.)` : ''}`;
const anchor = (heading) => heading.toLowerCase().replace(/[^\w\- ]/g, '').replace(/ /g, '-');

function chapterTable(doc, { id }) {
  const lines = [`### ${doc.product.name}: ${CHAPTER_TITLES[id]}`, '', '| Row | Level | Remarks | Files |', '|---|---|---|---|'];
  for (const { num, adherence } of rowsOf(doc).filter((r) => r.chapter === id)) {
    const row = parseNotes(adherence.notes);
    const { evidence, related } = row;
    const files = [...evidence.map(fileLink), ...related.map((f) => `Not proof, see ${fileLink(f)}`)].join('<br>');
    lines.push(`| ${num} ${nameOf[num]} | **${LEVELS[adherence.level]}** | ${remarkCell(row)} | ${files} |`);
  }
  return [...lines, ''];
}

function summaryTable(reports) {
  const kinds = [
    ['Supports, shown by a test', (l, r) => l === 'supports' && !absenceOf(r)],
    ...ABSENCE.map(([prefix]) => [`Supports, "${prefix}"`, (l, r) => l === 'supports' && r.startsWith(prefix)]),
    ...Object.entries(LEVELS).slice(1).map(([level, label]) => [label, (l) => l === level]),
  ];
  const counts = (doc, test) => rowsOf(doc).filter(({ adherence: a }) => test(a.level, parseNotes(a.notes).remark)).length;
  return [
    `| Level | ${reports.map((r) => r.doc.product.name).join(' | ')} |`,
    `|---|${reports.map(() => '---:|').join('')}`,
    ...kinds.map(([label, test]) => `| ${label} | ${reports.map((r) => counts(r.doc, test)).join(' | ')} |`),
    `| All rows | ${reports.map((r) => rowsOf(r.doc).length).join(' | ')} |`,
  ];
}

/** The whole Markdown report. */
export function renderReport(reports) {
  const { report_date: date, author, notes } = reports[0].doc;
  const commit = commitOf(reports[0].doc);
  // The how-to videos the hub's media rows describe, named in its notes (their last sentence).
  const videos = notes.match(/The how-to videos reviewed are .+$/)?.[0];
  const later = reports
    .map(({ doc }) => [doc.product.name, rowsOf(doc).filter((r) => parseNotes(r.adherence.notes).read).map((r) => r.num)])
    .filter(([, nums]) => nums.length)
    .map(([name, nums]) => `${name} ${nums.toSorted((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(', ')}`);
  const gaps = reports.flatMap(({ doc }) => {
    const rows = rowsOf(doc);
    const at = (level) => rows.filter((r) => r.adherence.level === level);
    return [
      `**${doc.product.name}** (${at('not-evaluated').length} more rows are not evaluated)`,
      '',
      ...[...at('does-not-support'), ...at('partially-supports')].map(
        ({ num, adherence }) => `- **${LEVELS[adherence.level]}** ${num} ${nameOf[num]}: ${remarkCell(parseNotes(adherence.notes))}`,
      ),
      '',
    ];
  });
  return [
    '# Accessibility conformance report',
    '',
    '<!-- Generated by scripts/accessibility-conformance.mjs from docs/accessibility/*.openacr.yaml; do not edit by hand. -->',
    '',
    `This is ESCAPE Suite's accessibility conformance report in OpenACR format. It is **self-assessed** by ${author.company_name}, from the source code and its automated tests. It is **not a certification**, no third party has reviewed it, and nobody has yet tested the products by hand with a screen reader or another assistive technology.`,
    '',
    `Report date: ${date}. Read from the \`main\` branch as of commit \`${commit}\`.${videos ? ` ${videos}` : ''}`,
    ...(later.length
      ? ['', `These rows were read again later, after a change to what they describe. Each gives its date, and is true of \`main\` at the end of that day (UTC), not of the commit and version above: ${later.join('; ')}.`]
      : []),
    '',
    '| Product | Version read | What it is | OpenACR source |',
    '|---|---|---|---|',
    ...reports.map(
      ({ file, doc }) =>
        `| ${doc.product.name} | ${doc.product.version} | ${cell(doc.product.description)} | [\`${file}\`](${file.replace('docs/', '')}) |`,
    ),
    '',
    `Questions, or a barrier you have met: ${author.email}.`,
    '',
    '## What it covers',
    '',
    '- Every Level A and AA success criterion of WCAG 2.0, 2.1 and 2.2. Section 508 requires the WCAG 2.0 ones. WCAG 2.1 added 1.3.4, 1.3.5, 1.4.10 to 1.4.13, 2.1.4, 2.5.1 to 2.5.4 and 4.1.3; WCAG 2.2 added 2.4.11, 2.5.7, 2.5.8, 3.2.6, 3.3.7 and 3.3.8.',
    '- The Revised Section 508 Standards, Chapter 5 (software) and Chapter 6 (support documentation and services).',
    '- Left out: WCAG Level AAA, Chapter 3 (functional performance criteria), which has not been evaluated, and Chapter 4 (hardware), because these are web pages.',
    '',
    `The row numbers and names come from the U.S. General Services Administration's OpenACR catalog \`${CATALOG.catalog}\`.`,
    '',
    '## How to read the levels',
    '',
    '- **Supports**: a named automated test shows the criterion met, with no failure known to us. Three kinds of "Supports" rest on no test. They say so in their first words, and the summary counts them apart:',
    '  - **No such content:** the product has nothing the criterion is about. The file named shows it.',
    '  - **Does not apply:** a Section 508 provision about something the product does not do. The file named shows it.',
    '  - **Always satisfied:** used for 4.1.1 Parsing alone, which W3C says to treat as always met in WCAG 2.0 and 2.1 and removed from WCAG 2.2.',
    '- **Partially supports**: a named test shows part of the product meeting the criterion. The rest fails, or was not tested; the remark says which.',
    '- **Does not support**: there is a failure we know of, in the file named, and no test shows the rest meeting the criterion.',
    '- **Not evaluated**: we do not know. The files listed are where to look, not proof. Every row that only a manual screen-reader pass can settle is here, unless the source already shows a failure.',
    '',
    'The automated accessibility audits use axe-core, which finds only some kinds of failure. A clean audit is quoted only for the rules it ran.',
    '',
    '## Where this departs from the VPAT',
    '',
    'VPAT is a registered mark of the Information Technology Industry Council (ITI). This report is not a VPAT and does not use the ITI template. It differs from one in these ways:',
    '',
    '- "Not evaluated" is used on Level A and AA and Section 508 rows. The VPAT allows it on Level AAA rows alone. We would rather say so than guess.',
    '- "Not Applicable" is not used. Such rows say "Supports", with the opening words above.',
    '- "Partially supports" and "Does not support" have the meanings above, which turn on what is tested and known, not on how much of the product fails.',
    '- Chapter 3, the functional performance criteria, has no rows.',
    '- Each product has its own OpenACR file and its own tables here.',
    '',
    '## Summary',
    '',
    ...summaryTable(reports),
    '',
    '## Known gaps',
    '',
    'Every row that says "Does not support" or "Partially supports". A row that is not evaluated may hide more.',
    '',
    ...gaps,
    ...reports.flatMap(({ doc }) => [
      `## ${doc.product.name}`,
      '',
      ...CATALOG.chapters.map((c) => {
        const heading = `${doc.product.name}: ${CHAPTER_TITLES[c.id]}`;
        return `- [${CHAPTER_TITLES[c.id]}](#${anchor(heading)})`;
      }),
      '',
      ...CATALOG.chapters.flatMap((c) => chapterTable(doc, c)),
    ]),
    '## Keeping it true',
    '',
    'Edit the OpenACR files, then run `node scripts/accessibility-conformance.mjs --write`. `pnpm test:scripts` fails when this page and those files disagree, when a file or test they name is gone, when a row with no date of its own names one that the commit above does not have, when a row claims more than its evidence allows, or when a "No such content" row the checker can search for stops being true. A release does not re-assess the report: it speaks for the versions, date and commit above, and a row read again later for its own date.',
    '',
  ].join('\n');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const reports = loadReports();
  const problems = reportProblems(reports);
  if (process.argv.includes('--write')) {
    if (problems.length === 0) writeFileSync(join(repoRoot, REPORT_PATH), renderReport(reports));
  } else if (!existsSync(join(repoRoot, REPORT_PATH)) || readFileSync(join(repoRoot, REPORT_PATH), 'utf8') !== renderReport(reports)) {
    problems.push(`${REPORT_PATH} is out of date: run with --write`);
  }
  for (const problem of problems) console.error(problem);
  process.exitCode = problems.length ? 1 : 0;
}

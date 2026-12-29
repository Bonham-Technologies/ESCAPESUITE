/**
 * Guards docs/ACCESSIBILITY-CONFORMANCE.md (ESCSUITE-655), the self-assessed
 * accessibility conformance report, and the four OpenACR files it is rendered
 * from (`docs/accessibility/*.openacr.yaml`).
 *
 * Buyers rely on the report, so a wrong "Supports" is the worst thing it can
 * hold. The rules live in `scripts/accessibility-conformance.mjs`; here they
 * run on the real files and on copies broken on purpose, to show each one
 * bites. Versions are deliberately not compared with the packages' own: the
 * report says what was read and when, and a release does not re-assess it.
 *
 * Node's built-in runner; the YAML is read with the `yaml` package:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';
import {
  CATALOG,
  LEVELS,
  MANUAL_ONLY,
  PRODUCTS,
  REPORT_PATH,
  hasTest,
  loadReports,
  parseNotes,
  renderReport,
  reportProblems,
  rowsOf,
} from './accessibility-conformance.mjs';
import { isShallow } from './how-it-is-built.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (path) => readFileSync(join(root, path), 'utf8');
const reports = loadReports(root);
const page = read(REPORT_PATH);

/** The problems of a copy of the reports after `change(row, report)` edits one row of one product. */
function problemsAfter(product, num, change, options) {
  const copy = structuredClone(reports);
  const report = copy.find((r) => r.id === product);
  const row = rowsOf(report.doc).find((r) => r.num === num);
  assert.ok(row, `${product} has no row ${num}`);
  change(row.adherence, report);
  return reportProblems(copy, root, options);
}

const bites = (problems, pattern) =>
  assert.ok(
    problems.some((p) => pattern.test(p)),
    `expected a problem matching ${pattern}, got:\n${problems.join('\n') || '(none)'}`,
  );

describe('the real report', () => {
  test('covers the hub, ESCAPECRAFT, ESCAPEARTIST and the player page', () => {
    assert.deepEqual(reports.map((r) => r.id), ['hub', 'craft', 'artist', 'player']);
  });

  test('passes every rule', () => {
    assert.deepEqual(reportProblems(reports, root), []);
  });

  test('has every Level A and AA criterion and every Chapter 5 and 6 row, for each product', () => {
    const wanted = CATALOG.chapters.flatMap((c) => c.criteria.map(([num]) => num));
    // 56 WCAG 2.0, 2.1 and 2.2 criteria, 26 Chapter 5 rows, 5 Chapter 6 rows.
    assert.equal(wanted.length, 87);
    for (const { id, doc } of reports) assert.deepEqual(rowsOf(doc).map((r) => r.num), wanted, id);
  });

  test('the Markdown is the YAML, rendered', () => {
    assert.ok(
      page === renderReport(reports),
      `${REPORT_PATH} is out of date: run node scripts/accessibility-conformance.mjs --write`,
    );
  });

  test('says it is self-assessed, when, of which versions and from which commit', () => {
    assert.match(page, /self-assessed/i);
    assert.match(page, /not a certification/i);
    assert.match(page, /\b20\d\d-\d\d-\d\d\b/);
    assert.match(page, /as of commit `?[0-9a-f]{8}/);
    for (const { doc } of reports) {
      assert.match(doc.product.version, /^\d+\.\d+\.\d+$/);
      assert.ok(page.includes(`| ${doc.product.name} | ${doc.product.version} |`), doc.product.name);
    }
  });

  test('names every row read after that commit, beside it and wherever its remark is (ESCSUITE-734)', () => {
    const list = page.match(/^These rows were read again later, .+$/m)?.[0] ?? '';
    for (const { doc } of reports) {
      const later = rowsOf(doc).filter((r) => parseNotes(r.adherence.notes).read);
      const named = list.split(`${doc.product.name} `)[1]?.split(/[;]|\.$/)[0].split(', ') ?? [];
      assert.deepEqual(named.toSorted(), later.map((r) => r.num).toSorted(), doc.product.name);
      for (const { num, adherence } of later) {
        const { remark, read: date } = parseNotes(adherence.notes);
        // In its table row, and in its bullet under "Known gaps" when it has one.
        const places = ['does-not-support', 'partially-supports'].includes(adherence.level) ? 2 : 1;
        const dated = page.split('\n').filter((line) => line.includes(` ${num} `) && line.includes(`${remark} (Read on ${date}.)`));
        assert.ok(dated.length >= places, `${doc.product.name} ${num}`);
      }
    }
  });

  test('names what it leaves out and where it departs from the VPAT', () => {
    for (const text of [/Level AAA/, /Chapter 3/, /Chapter 4/, /VPAT/, /Information Technology Industry Council/]) {
      assert.match(page, text);
    }
  });

  test('states every row that falls short of Supports under "Known gaps"', () => {
    const gaps = page.slice(page.indexOf('\n## Known gaps'), page.indexOf(`\n## ${reports[0].doc.product.name}`));
    for (const { id, doc } of reports) {
      for (const row of rowsOf(doc).filter((r) => ['does-not-support', 'partially-supports'].includes(r.adherence.level))) {
        assert.ok(gaps.includes(parseNotes(row.adherence.notes).remark), `${id} ${row.num}`);
      }
    }
    assert.match(gaps.slice(gaps.indexOf('**ESCAPEARTIST**')), /504\.2 .*no way to author an audio description/);
  });

  test('carries no private address', () => {
    for (const text of [page, ...PRODUCTS.map((p) => read(p.file))]) {
      assert.doesNotMatch(text, /atlassian|\/browse\/|bonham-ops|claude\.ai/i);
      for (const [address] of text.matchAll(/[\w.+-]+@[\w-]+\.[\w.-]*\w/g)) {
        assert.equal(address, 'support@bonham.tech');
      }
    }
  });

  test('every relative link lands on a file', () => {
    const missing = [...page.matchAll(/\]\((\.\.?\/[^)#\s]+|accessibility\/[^)#\s]+)/g)]
      .map(([, target]) => target)
      .filter((target) => !existsSync(join(root, 'docs', target)));
    assert.deepEqual(missing, []);
  });

  test('the README links it, outside the evidence section', () => {
    const readme = read('README.md');
    const at = readme.indexOf(`](${REPORT_PATH})`);
    assert.ok(at > 0, `README.md should link ${REPORT_PATH}`);
    assert.ok(at < readme.indexOf('## How we know it works'));
  });
});

describe('the rules bite', () => {
  test('a cited spec file that no longer exists', () => {
    bites(
      problemsAfter('hub', '2.4.1', (a) => (a.notes = a.notes.replace('keyboard-navigation.spec.ts', 'gone.spec.ts'))),
      /hub 2\.4\.1: .*gone\.spec\.ts does not exist/,
    );
    bites(
      problemsAfter('craft', '2.1.4', (a) => (a.notes = a.notes.replace(/^Evidence: .*$/m, 'Evidence: apps/craft/src/gone.ts'))),
      /craft 2\.1\.4: .*gone\.ts does not exist/,
    );
    bites(
      problemsAfter('player', '1.4.12', (a) => (a.notes = a.notes.replace(/^Related: .*$/m, 'Related: ../elsewhere.ts'))),
      /player 1\.4\.12: .*elsewhere\.ts is not a repository path/,
    );
  });

  test('a cited test title that is not in its file', () => {
    bites(
      problemsAfter('hub', '2.4.1', (a) => (a.notes = a.notes.replace('the skip link is', 'the skip link was'))),
      /hub 2\.4\.1: no test titled/,
    );
  });

  const wholeHistory = { skip: isShallow(root) && 'this clone is shallow, so the commit the report names cannot be read' };

  test('a row that cites what the named commit does not have, and gives no date of its own (ESCSUITE-734)', wholeHistory, () => {
    const undated = (a) => (a.notes = a.notes.replace(/^Read: .*$/m, ''));
    // A file added since (ESCSUITE-676), a test added since to a file that was there, and a file of a Not evaluated row.
    bites(
      problemsAfter('craft', '2.4.7', undated),
      /craft 2\.4\.7: the test "ESCAPECRAFT, before and after a recording" is not in commit 47b3054d, which the report names/,
    );
    bites(problemsAfter('hub', '1.2.2', undated), /hub 1\.2\.2: the test "each declared video .*" is not in commit/);
    bites(
      problemsAfter('player', '1.4.12', (a) => (a.notes += '\nRelated: apps/e2e/tests/accessibility/focus-indicator.spec.ts')),
      /player 1\.4\.12: apps\/e2e\/tests\/accessibility\/focus-indicator\.spec\.ts is not in commit/,
    );
  });

  test('a report that names a commit the repository does not have', wholeHistory, () => {
    const copy = structuredClone(reports);
    for (const { doc } of copy) doc.notes = doc.notes.replace(/as of commit \w+/, 'as of commit 00000000');
    assert.deepEqual(reportProblems(copy, root), PRODUCTS.map(({ id }) => `${id}: commit 00000000 is not in this repository`));
  });

  test('a date a row was read that is no day, or is not between the report and its last change', () => {
    for (const date of ['yesterday', '2026-12-21', '2026-12-26 or so', '2026-12-32', '2099-01-01']) {
      bites(problemsAfter('craft', '2.4.7', (a) => (a.notes = a.notes.replace(/^Read: .*$/m, `Read: ${date}`))), /craft 2\.4\.7: "Read: /);
    }
  });

  test('a missing, unknown, doubled or misplaced row', () => {
    const copy = structuredClone(reports);
    const [first] = copy[0].doc.chapters.success_criteria_level_a.criteria.splice(0, 1);
    bites(reportProblems(copy, root), /hub: 1\.1\.1 is missing/);
    copy[0].doc.chapters.success_criteria_level_aa.criteria.push(first);
    bites(reportProblems(copy, root), /hub: 1\.1\.1 is not a row of success_criteria_level_aa/);
    copy[1].doc.chapters.software.criteria.push(copy[1].doc.chapters.software.criteria[0]);
    bites(reportProblems(copy, root), /craft: 502\.2\.1 appears 2 times/);
  });

  test('a level outside the four, "not applicable" included', () => {
    assert.deepEqual(Object.keys(LEVELS), ['supports', 'partially-supports', 'does-not-support', 'not-evaluated']);
    for (const level of ['not-applicable', 'Supports', '']) {
      bites(problemsAfter('hub', '2.4.1', (a) => (a.level = level)), /hub 2\.4\.1: level/);
    }
  });

  test('a row only a manual pass can settle that claims anything', () => {
    for (const num of ['1.1.1', '1.3.1', '1.3.2', '1.3.3', '2.4.3', '2.4.4', '2.4.6', '3.3.1', '3.3.2', '4.1.2', '4.1.3', '502.3.1', '502.3.14']) {
      assert.ok(MANUAL_ONLY.has(num), num);
    }
    assert.equal(MANUAL_ONLY.size, 11 + 14);
    for (const level of ['supports', 'partially-supports']) {
      const copy = structuredClone(reports);
      for (const { doc } of copy) {
        for (const row of rowsOf(doc)) if (MANUAL_ONLY.has(row.num)) row.adherence.level = level;
      }
      const problems = reportProblems(copy, root).filter((p) => p.includes('only a manual screen-reader pass'));
      assert.deepEqual(
        problems.map((p) => p.split(':')[0]).sort(),
        PRODUCTS.flatMap(({ id }) => [...MANUAL_ONLY].map((num) => `${id} ${num}`)).sort(),
      );
    }
  });

  test('Supports or Partially supports with no test behind it', () => {
    for (const level of ['supports', 'partially-supports']) {
      bites(
        problemsAfter('craft', '1.4.12', (a) => {
          a.level = level;
          a.notes = 'Fine.\nEvidence: apps/craft/index.html';
        }),
        /craft 1\.4\.12: .*names no test/,
      );
    }
  });

  test('an absence remark in the wrong place', () => {
    const absent = (remark) => (a) => {
      a.level = 'supports';
      a.notes = `${remark}\nEvidence: apps/craft/index.html`;
    };
    // 502 and 503 rows are never "Supports" by exception.
    bites(problemsAfter('craft', '503.2', absent('Does not apply: a web page.')), /craft 503\.2: .*names no test/);
    bites(problemsAfter('craft', '504.2', absent('No such content: none.')), /craft 504\.2: .*names no test/);
    bites(problemsAfter('craft', '1.4.12', absent('Does not apply: none.')), /craft 1\.4\.12: .*names no test/);
    bites(problemsAfter('craft', '1.4.12', absent('Always satisfied: none.')), /craft 1\.4\.12: .*names no test/);
    bites(
      problemsAfter('craft', '4.1.1', (a) => (a.level = 'partially-supports')),
      /craft 4\.1\.1: "Always satisfied:" goes with Supports alone/,
    );
  });

  test('a row with no remark, no file, or the wrong word for its files', () => {
    bites(problemsAfter('hub', '1.4.12', (a) => (a.notes = '')), /hub 1\.4\.12: no remark/);
    bites(problemsAfter('hub', '1.4.12', (a) => (a.notes = 'Not tested.')), /hub 1\.4\.12: names no file/);
    bites(
      problemsAfter('hub', '1.4.12', (a) => (a.notes = a.notes.replace('Related:', 'Evidence:'))),
      /hub 1\.4\.12: a Not evaluated row lists "Related:" files, not "Evidence:"/,
    );
    bites(
      problemsAfter('hub', '2.4.1', (a) => (a.notes = a.notes.replaceAll('Evidence:', 'Related:'))),
      /hub 2\.4\.1: only a Not evaluated row lists "Related:"/,
    );
  });

  test('axe cited for what it did not check', () => {
    const cite = 'Evidence: apps/e2e/tests/accessibility/core.spec.ts :: ';
    const audit = `Audited.\n${cite}editor UI passes axe-core audit (\${theme} theme)`;
    for (const num of ['1.4.3', '1.4.11', '2.4.11', '2.5.3', '2.5.8']) {
      bites(
        problemsAfter('artist', num, (a) => Object.assign(a, { level: 'partially-supports', notes: audit })),
        new RegExp(`artist ${num.replaceAll('.', '\\.')}: .*axe audit`),
      );
    }
    bites(problemsAfter('artist', '1.4.3', (a) => (a.level = 'supports')), /artist 1\.4\.3: .*canvas/);
    bites(
      problemsAfter('player', '3.1.1', (a) => (a.notes = `Audited.\n${cite}landing page passes axe-core audit`)),
      /player 3\.1\.1: .*never opens the player page/,
    );
  });

  test('a how-to video published while the hub says it has none', () => {
    // The hub's rows as they were before its first video (ESCSUITE-642).
    const media = ['1.2.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.4.2', '2.2.2', '2.3.1'];
    const copy = structuredClone(reports);
    copy[0].doc.notes = copy[0].doc.notes.replace(/ The how-to videos reviewed are [^.]+\./, '');
    for (const { num, adherence } of rowsOf(copy[0].doc).filter((r) => media.includes(r.num))) {
      adherence.level = 'supports';
      adherence.notes = `No such content: ${num} has none.\nEvidence: docs/user/videos.json`;
    }
    assert.deepEqual(reportProblems(copy, root, { videos: [] }), []);
    const problems = reportProblems(copy, root, { videos: [{ id: 'new', src: 'https://x/download/v1/new.webm' }] });
    for (const num of media) {
      bites(problems, new RegExp(`hub ${num.replaceAll('.', '\\.')}: docs/user/videos\\.json lists a video`));
    }
    bites(problems, /hub notes: the media rows were read for no how-to video, but .* lists new \(v1\)/);
    assert.equal(problems.length, media.length + 1);
  });

  test('a how-to video added, remade or removed since the hub was read', () => {
    // The committed report, unchanged: only the list of videos moves.
    const { videos } = JSON.parse(readFileSync(join(root, 'docs/user/videos.json'), 'utf8'));
    assert.ok(videos.length > 0);
    assert.deepEqual(reportProblems(reports, root, { videos }), []);
    const stale = /hub notes: the media rows were read for .*, but docs\/user\/videos\.json lists .* Read rows 1\.2\.1/;
    const added = [...videos, { ...videos[0], id: 'one-more' }];
    const remade = videos.map((v) => ({ ...v, src: v.src.replace(/docs-videos-v\d+/, 'docs-videos-v99') }));
    for (const list of [added, remade, []]) {
      const problems = reportProblems(reports, root, { videos: list });
      bites(problems, stale);
      assert.equal(problems.length, 1);
    }
  });

  test('"No such content:" where the source has some', () => {
    // CRAFT binds keys, so the hub's claim would be false there.
    bites(
      problemsAfter('craft', '2.1.4', (a) => {
        a.level = 'supports';
        a.notes = 'No such content: no shortcuts.\nEvidence: apps/craft/index.html';
      }),
      /craft 2\.1\.4: "No such content:" but .* has/,
    );
  });

  test('"No such content:" for recorded media in an app that plays the user\'s own', () => {
    for (const product of ['craft', 'artist']) {
      for (const num of ['1.2.1', '1.2.2', '1.2.3', '1.2.5']) {
        bites(
          problemsAfter(product, num, (a) => {
            a.level = 'supports';
            a.notes = 'No such content: it ships none.\nEvidence: apps/craft/index.html';
          }),
          new RegExp(`${product} ${num.replaceAll('.', '\\.')}: .*user's own media`),
        );
      }
    }
  });

  test('a file with no date, version, commit or "self-assessed", or dates that disagree', () => {
    const broken = (change) => {
      const copy = structuredClone(reports);
      change(copy[2].doc);
      return reportProblems(copy, root);
    };
    bites(broken((d) => delete d.report_date), /artist: report_date/);
    bites(broken((d) => (d.report_date = '2026-01-01')), /report_date differs/);
    bites(broken((d) => delete d.product.version), /artist: product\.version/);
    bites(broken((d) => (d.notes = d.notes.replace(/self-assessed/gi, 'checked'))), /artist: notes .*self-assessed/);
    bites(broken((d) => (d.notes = d.notes.replace(/as of commit \w+/, ''))), /artist: notes .*commit/);
    bites(broken((d) => (d.catalog = '2.4-edition-wcag-2.0-508-en')), /artist: catalog/);
    bites(broken((d) => delete d.author.email), /artist: author\.email/);
    bites(broken((d) => (d.chapters.hardware.disabled = false)), /artist: hardware .*disabled/);
  });
});

test('a remark cannot break out of its table cell', () => {
  const copy = structuredClone(reports);
  rowsOf(copy[0].doc)[0].adherence.notes = 'A | pipe, a \\| pair and <b>.\nRelated: README.md';
  assert.ok(renderReport(copy).includes('| A \\| pipe, a \\\\\\| pair and &lt;b>. |'));
});

describe('the parsers', () => {
  test('parseNotes splits the remark from its files and test titles', () => {
    assert.deepEqual(parseNotes('One.\nTwo.\nEvidence: a/b.spec.ts :: a title: with (parts)\nEvidence: a/c.ts\nRelated: a/d.md\nRead: 2026-12-26'), {
      remark: 'One. Two.',
      read: '2026-12-26',
      evidence: [{ path: 'a/b.spec.ts', title: 'a title: with (parts)' }, { path: 'a/c.ts', title: undefined }],
      related: [{ path: 'a/d.md', title: undefined }],
    });
  });

  test('hasTest finds live tests only', () => {
    const source = [
      "  test('one', async () => {})",
      '    test(`two (${theme} theme)`, async () => {})',
      '  it(\n    "three", () => {})',
      "  // test('commented out', () => {})",
      "  test.skip('skipped', () => {})",
      "  test.fixme('broken', () => {})",
      "  it('four isn\\'t', () => {})",
      "  test.describe('a group', () => {})",
    ].join('\n');
    for (const title of ['one', 'two (${theme} theme)', 'three', "four isn't"]) assert.ok(hasTest(source, title), title);
    for (const title of ['on', 'commented out', 'skipped', 'broken', 'a group']) assert.ok(!hasTest(source, title), title);
  });
});

/**
 * Unit tests for the secret scan's report summary (ESCSUITE-592). Node's built-in runner:
 *
 *   pnpm test:scripts
 */
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  annotations,
  escapeData,
  escapeProperty,
  ignoreLine,
  markdownText,
  readFindings,
  summaryMarkdown,
  main,
} from './gitleaks-summary.mjs';

// A made-up secret: the report fields that carry it must never be copied out.
// Built at run time so the secret scan never sees a secret-shaped literal in this file.
const SECRET = ['AKIA', 'IOSFODNN7EXAMPLQ'].join('');

const finding = (overrides = {}) => ({
  RuleID: 'aws-access-token',
  Description: 'AWS access token',
  StartLine: 12,
  EndLine: 12,
  StartColumn: 3,
  EndColumn: 22,
  Match: `key = "${SECRET}"`,
  Secret: SECRET,
  Line: `const key = "${SECRET}";`,
  File: 'src/config.ts',
  Commit: '88f959de800d0392f5343eea79e64bd6dd6bd913',
  Author: 'Ada',
  Email: 'ada@example.com',
  Message: `adds ${SECRET}`,
  Fingerprint: '88f959de800d0392f5343eea79e64bd6dd6bd913:src/config.ts:aws-access-token:12',
  ...overrides,
});

test('readFindings keeps only the rule, file, line and commit', () => {
  const [kept] = readFindings(JSON.stringify([finding()]));
  assert.deepEqual(kept, {
    rule: 'aws-access-token',
    file: 'src/config.ts',
    line: 12,
    commit: '88f959de800d0392f5343eea79e64bd6dd6bd913',
  });
});

test('the suggested .gitleaksignore line is <file>:<rule>:<line>, with no commit', () => {
  // A PR's commit is not the one its squash merge lands on main, so an entry naming it
  // would let the PR pass and the push to main flag the same finding again.
  const [kept] = readFindings(JSON.stringify([finding()]));
  assert.equal(ignoreLine(kept), 'src/config.ts:aws-access-token:12');
  assert.ok(!ignoreLine(kept).includes(kept.commit.slice(0, 7)));
  assert.equal(ignoreLine({ rule: 'r', file: 'f', line: 0 }), '', 'no line, no ignore entry');

  const md = summaryMarkdown([kept], 'abc..def');
  assert.match(md, /\| src\/config\.ts:aws-access-token:12 \|$/m, 'the table offers the commit-less line');
  assert.ok(!md.includes(`${kept.commit}:`), 'no commit-prefixed fingerprint is offered');
  assert.match(md, /<file>:<rule>:<line>/);
  const [note] = annotations([kept]);
  assert.match(note, /\.gitleaksignore line, once checked as a fake fixture: src\/config\.ts:aws-access-token:12$/);
  assert.ok(!note.includes(`${kept.commit}:`));
});

test('readFindings rejects a report that is not a JSON array', () => {
  assert.throws(() => readFindings('{"RuleID":"x"}'), /not a JSON array/);
  assert.throws(() => readFindings('not json'));
});

test('readFindings accepts an empty report', () => {
  assert.deepEqual(readFindings('[]'), []);
});

test('no secret text reaches the annotations or the summary', () => {
  const findings = readFindings(JSON.stringify([finding(), finding({ File: 'b.env', StartLine: 1 })]));
  const out = [...annotations(findings), summaryMarkdown(findings, 'abc..def')].join('\n');
  assert.ok(!out.includes(SECRET), 'a secret leaked into the output');
  assert.ok(!out.includes('ada@example.com'), 'author email copied into the output');
});

test('one warning annotation per finding, on its file and line', () => {
  const lines = annotations(readFindings(JSON.stringify([finding()])));
  assert.equal(lines.length, 1);
  assert.equal(
    lines[0],
    '::warning file=src/config.ts,line=12,title=gitleaks aws-access-token::' +
      'Possible secret (rule aws-access-token) in commit 88f959de800d. ' +
      '.gitleaksignore line, once checked as a fake fixture: src/config.ts:aws-access-token:12',
  );
});

test('workflow-command properties and data are escaped', () => {
  assert.equal(escapeProperty('a,b:c%d\re\nf'), 'a%2Cb%3Ac%25d%0De%0Af');
  assert.equal(escapeData('a:b,c%d\re\nf'), 'a:b,c%25d%0De%0Af');
});

test('a file name cannot inject a workflow command or break out of its annotation', () => {
  const evil = 'x,line=1::pwn\n::add-mask::y%0A.js';
  const [line] = annotations(readFindings(JSON.stringify([finding({ File: evil, Fingerprint: `c:${evil}:r:1` })])));
  assert.equal(line.split('\n').length, 1, 'the annotation must stay on one line');
  assert.ok(line.startsWith('::warning file=x%2Cline=1%3A%3Apwn%0A%3A%3Aadd-mask%3A%3Ay%250A.js,line=12,'));
  assert.ok(!line.includes('\n::add-mask::'));
});

test('markdownText turns every character outside a safe set into an HTML entity', () => {
  assert.equal(markdownText('src/a-b.ts'), 'src/a-b.ts');
  assert.equal(markdownText('a|b`c<d>[e](f)*_\n'), 'a&#124;b&#96;c&#60;d&#62;&#91;e&#93;&#40;f&#41;&#42;&#95;&#10;');
});

test('the summary is a table of rule, file:line, commit and ignore line, with every cell escaped', () => {
  const evil = 'a|b<script>`x`.js';
  const md = summaryMarkdown(readFindings(JSON.stringify([finding({ File: evil, Fingerprint: `c:${evil}:r:1` })])), 'abc..def');
  assert.match(md, /^## Secret scan \(gitleaks\)$/m);
  assert.match(md, /1 possible secret/);
  assert.match(md, /\| Rule \| File:line \| Commit \| \.gitleaksignore line \|/);
  assert.ok(!md.includes('<script>'), 'raw HTML in the summary');
  assert.ok(!md.includes('a|b'), 'a raw pipe breaks the table');
  // Every table row has exactly the header's five pipes.
  for (const row of md.split('\n').filter((l) => l.startsWith('|'))) {
    assert.equal(row.split('|').length - 1, 5, `row has extra cells: ${row}`);
  }
});

test('the summary for a clean scan says so and has no table', () => {
  const md = summaryMarkdown([], 'abc..def');
  assert.match(md, /No secrets found/);
  assert.doesNotMatch(md, /\| Rule \|/);
});

test('an incomplete scan never reads as clean', () => {
  const md = summaryMarkdown([], 'abc..def', { incomplete: true });
  assert.match(md, /Scan incomplete/);
  assert.doesNotMatch(md, /No secrets found/);
  const withFinding = summaryMarkdown(readFindings(JSON.stringify([finding()])), 'abc..def', { incomplete: true });
  assert.match(withFinding, /Scan incomplete/);
  assert.match(withFinding, /\| Rule \|/);
});

test('main prints annotations and appends the summary to GITHUB_STEP_SUMMARY', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gitleaks-summary-'));
  try {
    const report = join(dir, 'report.json');
    const summary = join(dir, 'summary.md');
    writeFileSync(report, JSON.stringify([finding()]));
    writeFileSync(summary, 'before\n');
    const out = [];
    const code = main([report], { GITHUB_STEP_SUMMARY: summary, SCAN_RANGE: 'a..b' }, (s) => out.push(s));
    assert.equal(code, 0);
    assert.equal(out.filter((l) => l.startsWith('::warning ')).length, 1);
    const written = readFileSync(summary, 'utf8');
    assert.match(written, /^before\n## Secret scan/);
    assert.ok(!written.includes(SECRET) && !out.join('\n').includes(SECRET));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('main fails on a missing or malformed report', () => {
  const dir = mkdtempSync(join(tmpdir(), 'gitleaks-summary-'));
  try {
    const bad = join(dir, 'bad.json');
    writeFileSync(bad, '{}');
    const out = [];
    assert.equal(main([join(dir, 'missing.json')], {}, (s) => out.push(s)), 1);
    assert.equal(main([bad], {}, (s) => out.push(s)), 1);
    assert.equal(main([], {}, (s) => out.push(s)), 2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

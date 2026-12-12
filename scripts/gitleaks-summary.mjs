#!/usr/bin/env node
/**
 * Secret scan report (ESCSUITE-592): turns gitleaks' JSON report into one `::warning`
 * annotation per finding and a table in the job summary.
 *
 *   node scripts/gitleaks-summary.mjs <report.json>
 *
 * Only a finding's rule, file, line, commit and fingerprint are read. The report's
 * Secret, Match, Line, author and message fields are never copied out, so no secret
 * reaches the log or the summary even if a scan ran without `--redact`. File names come
 * from the scanned commits, so they are escaped for workflow commands and for Markdown.
 * Runs in ci.yml's `secret-scan` job; tests in scripts/gitleaks-summary.test.mjs.
 */
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** A workflow-command property value (`file=`, `title=`), escaped as @actions/core does. */
export function escapeProperty(value) {
  return String(value)
    .replace(/%/g, '%25')
    .replace(/\r/g, '%0D')
    .replace(/\n/g, '%0A')
    .replace(/:/g, '%3A')
    .replace(/,/g, '%2C');
}

/** A workflow-command message, escaped as @actions/core does. */
export function escapeData(value) {
  return String(value).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

/** Text for the Markdown summary: anything outside letters, digits and `./:-` becomes an HTML entity. */
export function markdownText(value) {
  return String(value).replace(/[^A-Za-z0-9./:-]/g, (ch) => `&#${ch.codePointAt(0)};`);
}

/**
 * The findings in a gitleaks JSON report, reduced to the fields that carry no secret.
 * @param {string} text
 * @returns {{ rule: string, file: string, line: number, commit: string, fingerprint: string }[]}
 */
export function readFindings(text) {
  const report = JSON.parse(text);
  if (!Array.isArray(report)) throw new Error('the gitleaks report is not a JSON array');
  return report.map((finding) => ({
    rule: String(finding.RuleID ?? ''),
    file: String(finding.File ?? ''),
    line: Number.isInteger(finding.StartLine) ? finding.StartLine : 0,
    commit: String(finding.Commit ?? ''),
    fingerprint: String(finding.Fingerprint ?? ''),
  }));
}

/** One `::warning` workflow command per finding. */
export function annotations(findings) {
  return findings.map(({ rule, file, line, commit, fingerprint }) => {
    const props = [`file=${escapeProperty(file)}`];
    if (line > 0) props.push(`line=${line}`);
    props.push(`title=${escapeProperty(`gitleaks ${rule}`)}`);
    const where = commit ? ` in commit ${commit.slice(0, 12)}` : '';
    const message = `Possible secret (rule ${rule})${where}. Fingerprint: ${fingerprint}`;
    return `::warning ${props.join(',')}::${escapeData(message)}`;
  });
}

/**
 * The job summary: a count, and a table of rule, file:line, commit and fingerprint.
 * `incomplete` (gitleaks logged an error) says so instead of claiming a clean scan.
 */
export function summaryMarkdown(findings, range = '', { incomplete = false } = {}) {
  const lines = ['## Secret scan (gitleaks)', ''];
  const scanned = range ? ` Commits scanned: \`${range.replace(/[^0-9a-f. -]/g, '')}\`.` : '';
  if (incomplete) {
    lines.push('**Scan incomplete:** gitleaks reported errors (see the job log), so any findings below may be partial.', '');
  }
  if (findings.length === 0) {
    if (incomplete) return lines.join('\n');
    lines.push(`No secrets found.${scanned}`, '');
    return lines.join('\n');
  }
  const noun = findings.length === 1 ? 'possible secret' : 'possible secrets';
  lines.push(
    `**${findings.length} ${noun}** (values redacted).${scanned}`,
    '',
    '| Rule | File:line | Commit | Fingerprint |',
    '| --- | --- | --- | --- |',
  );
  for (const { rule, file, line, commit, fingerprint } of findings) {
    const at = line > 0 ? `${file}:${line}` : file;
    lines.push(
      `| ${markdownText(rule)} | ${markdownText(at)} | ${markdownText(commit.slice(0, 12))} | ${markdownText(fingerprint)} |`,
    );
  }
  lines.push(
    '',
    'A test fixture that is not a real secret can be listed in `.gitleaksignore` by its fingerprint, ' +
      'once someone has checked it by hand; a real secret must be revoked, not ignored.',
    '',
  );
  return lines.join('\n');
}

/**
 * @param {string[]} argv
 * @param {Record<string, string | undefined>} env
 * @param {(line: string) => void} print
 * @returns {number} the exit code
 */
export function main(argv, env = process.env, print = (line) => console.log(line)) {
  const [reportPath] = argv;
  if (!reportPath) {
    print('usage: node scripts/gitleaks-summary.mjs <report.json>');
    return 2;
  }
  let findings;
  try {
    findings = readFindings(readFileSync(reportPath, 'utf8'));
  } catch (error) {
    print(`::error::Could not read the gitleaks report: ${escapeData(error.message)}`);
    return 1;
  }
  for (const line of annotations(findings)) print(line);
  const markdown = summaryMarkdown(findings, env.SCAN_RANGE ?? '', { incomplete: env.SCAN_INCOMPLETE === '1' });
  if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, markdown);
  else print(markdown);
  print(`gitleaks: ${findings.length} finding(s).`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  process.exitCode = main(process.argv.slice(2));
}

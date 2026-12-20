/**
 * The model-results ledger rows the captions bake-off writes (ESCSUITE-615).
 *
 * Every Bonham Technologies model test and bake-off writes one CSV with the
 * columns below, in this order: one row per model, per test, per role. This
 * module builds the captions rows, writes and reads that CSV, and checks each
 * row against the ledger's rules (`ledgerProblems`), so a row the runner
 * writes can be added to the shared ledger as it is.
 */
import { existsSync, readFileSync } from 'node:fs'

export const LEDGER_COLUMNS = [
  'date', 'test', 'role', 'model', 'provider', 'open_weight', 'self_hostable', 'reasoning_effort', 'runs',
  'score', 'score_max', 'score_unit', 'hard_rule_violations', 'cost_usd', 'cost_per_unit', 'unit',
  'grader', 'notes', 'source', 'suite', 'suite_version', 'harness_commit', 'licence', 'params_total',
  'params_active', 'serve_memory_gb', 'quantisation',
]

export const TEST = 'bakeoff-escapesuite'
export const ROLE = 'captions'
export const SOURCE = 'Bonham-Technologies/ESCAPESUITE:docs/model-bakeoff.md'
export const SCORE_UNIT = '100 minus word error rate %, English set (higher is better)'
export const GRADER = 'word error rate (automatic)'
export const UNIT = 'audio hour'
const WEIGHTS_ONLY = ['licence', 'params_total', 'params_active', 'serve_memory_gb', 'quantisation']

/** One CSV field, quoted when it holds a comma, a quote or a line break. */
export function csvField(value) {
  const s = value === null || value === undefined ? '' : String(value)
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export const csvLine = (values) => values.map(csvField).join(',')

/** Parse CSV text (RFC 4180: quoted fields, doubled quotes, line breaks in quotes). */
export function parseCsv(text) {
  const rows = []
  let row = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"'
        i++
      } else if (ch === '"') quoted = false
      else field += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (quoted) throw new Error('unterminated quoted field')
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

/** Read a ledger CSV: `{ header, rows }` with rows as objects. */
export function readLedger(path) {
  const [header, ...lines] = parseCsv(readFileSync(path, 'utf8'))
  return {
    header,
    rows: lines.map((values, n) => {
      if (values.length !== header.length) throw new Error(`${path} line ${n + 2}: ${values.length} fields, header has ${header.length}`)
      return Object.fromEntries(header.map((h, i) => [h, values[i]]))
    }),
  }
}

export const ledgerText = (rows, withHeader = true) =>
  (withHeader ? csvLine(LEDGER_COLUMNS) + '\n' : '') + rows.map((r) => csvLine(LEDGER_COLUMNS.map((c) => r[c])) + '\n').join('')

/**
 * Why a row breaks the ledger's rules, as a list of problems (empty when it
 * is fine): the columns, the required fields, the allowed values, numbers that
 * parse, a score within 0..score_max, a positive whole number of runs, an ISO
 * date, a cost per unit exactly when there is a unit, open weights behind any
 * self-hosting claim, a note for any blank weights claim, and blank weights
 * columns for a closed model.
 */
export function ledgerProblems(input) {
  // Judge the row as the CSV holds it: every value a string, so a 0 is "0", not empty.
  const row = Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v === null || v === undefined ? '' : String(v)]))
  const problems = []
  const keys = Object.keys(row)
  if (keys.join(',') !== LEDGER_COLUMNS.join(',')) problems.push('columns are not the ledger columns in order')
  for (const col of ['date', 'test', 'role', 'model', 'provider', 'source']) if (!String(row[col] ?? '').trim()) problems.push(`${col} is empty`)
  if (!['yes', 'no', ''].includes(row.open_weight)) problems.push(`open_weight ${row.open_weight}`)
  if (!['yes', 'no', 'partial', ''].includes(row.self_hostable)) problems.push(`self_hostable ${row.self_hostable}`)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.date) || Number.isNaN(Date.parse(`${row.date}T00:00:00Z`))) problems.push(`date ${row.date} is not YYYY-MM-DD`)
  if (!/^\d+$/.test(String(row.runs)) || Number(row.runs) <= 0) problems.push('runs must be a positive whole number')
  const score = Number(row.score)
  const max = Number(row.score_max)
  if (row.score === '' || row.score_max === '' || Number.isNaN(score) || Number.isNaN(max)) problems.push('score and score_max must be numbers')
  else if (!(score >= 0 && score <= max)) problems.push(`score ${score} outside 0..${max}`)
  if (row.hard_rule_violations !== '' && !(/^\d+$/.test(row.hard_rule_violations))) problems.push('hard_rule_violations')
  for (const col of ['cost_usd', 'cost_per_unit']) if (row[col] !== '' && !(Number(row[col]) >= 0)) problems.push(`${col} is negative or not a number`)
  if (Boolean(row.cost_per_unit) !== Boolean(row.unit)) problems.push('cost_per_unit needs a unit')
  if (['yes', 'partial'].includes(row.self_hostable) && row.open_weight !== 'yes') problems.push('self-hostable without open weights')
  if ((!row.open_weight || !row.self_hostable) && !String(row.notes ?? '').trim()) problems.push('a blank weights claim needs a note saying why')
  if (row.open_weight === 'no') for (const col of WEIGHTS_ONLY) if (String(row[col] ?? '').trim()) problems.push(`${col} must be blank for a closed-weight model`)
  return problems
}

const fixed = (n, digits = 1) => (n === null || n === undefined ? 'not measured' : n.toFixed(digits))

/** The `notes` text of a row: every figure besides the headline, in plain words. */
export function notesFor(candidate, result, run) {
  const parts = []
  const sets = Object.entries(result.byCondition).map(([k, v]) => (v.notMeasured ? `${k} not measured (${v.notMeasured})` : `${k} ${fixed(v.wer)}`))
  parts.push(`WER % by set: ${sets.join('; ')}`)
  const cer = Object.entries(result.byLanguage).map(([k, v]) => (v.notMeasured ? `${k} not measured` : `${k} ${fixed(v.cer)}`))
  parts.push(`CER % by language: ${cer.join('; ')}`)
  const t = result.timing
  parts.push(
    t.measured
      ? `caption timing error: mean ${Math.round(t.meanStartErrorMs)} ms at starts and ${Math.round(t.meanEndErrorMs)} ms at ends over ${t.matched} matched segments (${t.unmatchedReference} reference and ${t.unmatchedHypothesis} model segments unmatched)`
      : `caption timing error not measured (${t.reason})`
  )
  parts.push(`real-time factor ${fixed(result.realTimeFactor, 3)} on ${run.cpu}, ${run.threads} thread, ${run.runtime}`)
  parts.push(`model files ${run.modelBytes === null ? 'not measured' : `${(run.modelBytes / 1e6).toFixed(1)} MB`}`)
  parts.push(`peak RSS of the run's process ${run.peakRssMb === null ? 'not measured' : `${Math.round(run.peakRssMb)} MB`} (Node included)`)
  parts.push(`load ${fixed(run.loadSeconds, 1)} s`)
  if (candidate.weights) parts.push(`weights ${candidate.weights.repo}@${candidate.weights.revision.slice(0, 7)}`)
  parts.push('one deterministic pass (greedy, temperature 0); compute is the cost, no tokens')
  if (candidate.note) parts.push(candidate.note)
  return parts.join('. ') + '.'
}

/** The ledger row of one model's run. */
export function rowFor(candidate, result, run) {
  if (result.englishWordAccuracy === null) throw new Error(`${candidate.id}: no English score, so no ledger row`)
  return {
    date: run.date,
    test: TEST,
    role: ROLE,
    model: candidate.model,
    provider: candidate.provider,
    open_weight: candidate.open_weight ?? '',
    self_hostable: candidate.self_hostable ?? '',
    reasoning_effort: 'none',
    runs: 1,
    score: result.englishWordAccuracy.toFixed(2),
    score_max: 100,
    score_unit: SCORE_UNIT,
    hard_rule_violations: '',
    cost_usd: 0,
    cost_per_unit: 0,
    unit: UNIT,
    grader: GRADER,
    notes: notesFor(candidate, result, run),
    source: SOURCE,
    suite: run.suite,
    suite_version: run.suiteVersion,
    harness_commit: run.harnessCommit,
    licence: candidate.licence ?? '',
    params_total: candidate.params_total ?? '',
    params_active: candidate.params_active ?? '',
    serve_memory_gb: candidate.serve_memory_gb ?? '',
    quantisation: candidate.quantisation ?? '',
  }
}

/**
 * Why rows can't be appended to the CSV at `path`: a different header, a row
 * of another suite or suite version (rows of different versions are never
 * ranked together, so they never share a results file), or a row already there
 * for one of `models` (the ledger keeps one row per model, test and role).
 * Empty when they can.
 */
export function appendProblems(path, suite, suiteVersion, models = []) {
  if (!existsSync(path)) return []
  const { header, rows } = readLedger(path)
  if (header.join(',') !== LEDGER_COLUMNS.join(',')) return [`${path} does not have the ledger header`]
  const problems = []
  const other = rows.filter((r) => r.suite !== suite || String(r.suite_version) !== String(suiteVersion))
  if (other.length) problems.push(`${path} holds ${other.length} row(s) of another suite or version (${other[0].suite} v${other[0].suite_version}); this run is ${suite} v${suiteVersion}`)
  const again = models.filter((m) => rows.some((r) => r.model === m && r.test === TEST && r.role === ROLE))
  if (again.length) problems.push(`${path} already has a row for ${again.join(', ')} (one row per model, test and role)`)
  return problems
}

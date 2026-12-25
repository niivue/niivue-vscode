#!/usr/bin/env node
/**
 * scripts/coverage/aggregate.test.mjs
 *
 * Unit tests for the report merge and the overall + delta synthesis in
 * aggregate.mjs.
 *
 * Runs standalone with `node`: no Vitest, no test runner — just node:assert
 * with a tiny `test` shim. The aggregator is a one-off CI script with no
 * test framework dependency, and adding one would mean pulling Vitest into
 * the root package; not worth it for a few assertions.
 *
 *   node scripts/coverage/aggregate.test.mjs
 *
 * Bucket-agnostic: tests use BUCKETS[0] as the "this run measured" bucket
 * and the rest as "from baseline", so the suite is unaffected by future
 * BUCKETS additions or removals.
 */
import assert from 'node:assert/strict'
import {
  mergeReports,
  synthesiseOverall,
  resolveOverall,
  buildBadgeJson,
  computeStats,
  BUCKETS,
} from './aggregate.mjs'

// The bucket-agnostic fixtures below assume BUCKETS has at least 2 entries
// (one to mark "measured this run", at least one more to receive "filled
// from baseline"). If the project layout ever collapses to a single bucket,
// the tests should fail loudly rather than vacuously pass.
assert.ok(BUCKETS.length >= 2, 'tests assume at least 2 buckets')

let passed = 0
let failed = 0

function test(name, fn) {
  try {
    fn()
    console.log(`  ✓ ${name}`)
    passed++
  } catch (err) {
    console.log(`  ✗ ${name}`)
    console.log(`    ${err.message}`)
    failed++
  }
}

const zeroCounts = () => ({
  statements: { covered: 0, total: 0 },
  branches: { covered: 0, total: 0 },
  functions: { covered: 0, total: 0 },
  lines: { covered: 0, total: 0 },
})

const pct = (n) => (n.total === 0 ? null : Math.round((n.covered / n.total) * 1000) / 10)

// Build a summary stub matching what bucketData() produces.
// `measured` maps bucket index → per-metric counts (only `lines` required;
// others default to zero). Indices not present produce a zero-counts bucket.
function summaryWith(measured, overallLines = null) {
  const result = {}
  for (let i = 0; i < BUCKETS.length; i++) {
    const b = BUCKETS[i]
    const m = measured[i]
    const counts = zeroCounts()
    if (m?.lines) counts.lines = m.lines
    if (m?.statements) counts.statements = m.statements
    if (m?.branches) counts.branches = m.branches
    if (m?.functions) counts.functions = m.functions
    result[b.id] = {
      label: b.label,
      stats: {
        statements: pct(counts.statements),
        branches: pct(counts.branches),
        functions: pct(counts.functions),
        lines: pct(counts.lines),
      },
      counts,
    }
  }
  result._overall = {
    label: 'Overall',
    stats: { statements: null, branches: null, functions: null, lines: overallLines },
    counts: zeroCounts(),
  }
  return result
}

// Same as summaryWith but omits `counts` everywhere — simulates an old-schema
// baseline (the one currently deployed at niivue.github.io/.../coverage/main/).
function legacySummary(measuredPctByIndex, overallLines = null) {
  const result = {}
  for (let i = 0; i < BUCKETS.length; i++) {
    const b = BUCKETS[i]
    result[b.id] = { label: b.label, stats: { lines: measuredPctByIndex[i] ?? null } }
  }
  result._overall = { label: 'Overall', stats: { lines: overallLines } }
  return result
}

console.log('synthesiseOverall')

test('returns null when there is no baseline', () => {
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  assert.equal(synthesiseOverall(summary, null), null)
})

test('returns null when baseline lacks per-bucket counts (old schema)', () => {
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  const baseline = legacySummary({ 0: 84.3 }, 33.8)
  assert.equal(synthesiseOverall(summary, baseline), null)
})

test('folds baseline counts for unmeasured buckets, this run for measured', () => {
  // This run measured bucket 0 only.
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  // Baseline: bucket 0 = 30/51, every other bucket = 50/100.
  const baselineMeasured = { 0: { lines: { covered: 30, total: 51 } } }
  let baselineOtherCovered = 0
  let baselineOtherTotal = 0
  for (let i = 1; i < BUCKETS.length; i++) {
    baselineMeasured[i] = { lines: { covered: 50, total: 100 } }
    baselineOtherCovered += 50
    baselineOtherTotal += 100
  }
  const baseline = summaryWith(baselineMeasured)

  const synth = synthesiseOverall(summary, baseline)
  assert.equal(synth.partial, true)
  // This run's bucket 0 (43/51) + baseline for the remaining N-1 buckets.
  assert.equal(synth.counts.lines.covered, 43 + baselineOtherCovered)
  assert.equal(synth.counts.lines.total, 51 + baselineOtherTotal)
})

test('partial = true when a bucket is missing from both this run AND baseline', () => {
  // Regression for the case where, e.g., a new bucket was just added to
  // BUCKETS in this PR but baseline (from a previous main run) doesn't
  // know about it yet. Synthesis previously reported partial=false here,
  // which suppressed the "carried-over" disclosure on the overall — i.e.
  // the misleading-overall bug this function exists to prevent.
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  // Baseline knows about bucket 0 only.
  const baseline = summaryWith({ 0: { lines: { covered: 30, total: 51 } } })
  const synth = synthesiseOverall(summary, baseline)
  assert.equal(synth.partial, true, 'should flag partial even when baseline has no data for skipped buckets')
})

test('partial = false when every bucket ran this time', () => {
  const measured = {}
  let totalCovered = 0
  let totalLines = 0
  for (let i = 0; i < BUCKETS.length; i++) {
    measured[i] = { lines: { covered: 10 + i, total: 50 } }
    totalCovered += 10 + i
    totalLines += 50
  }
  const summary = summaryWith(measured)
  // Baseline has different (stale) numbers — should be ignored when this run
  // measured the same bucket.
  const baseline = summaryWith({ 0: { lines: { covered: 1, total: 50 } } })

  const synth = synthesiseOverall(summary, baseline)
  assert.equal(synth.partial, false)
  assert.equal(synth.counts.lines.covered, totalCovered)
  assert.equal(synth.counts.lines.total, totalLines)
})

console.log('\nresolveOverall')

test('partial run with new baseline → synthesised + apples-to-apples delta', () => {
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  // Baseline: bucket 0 was 30/51, others were 50/100 each.
  const baselineMeasured = { 0: { lines: { covered: 30, total: 51 } } }
  for (let i = 1; i < BUCKETS.length; i++) {
    baselineMeasured[i] = { lines: { covered: 50, total: 100 } }
  }
  const baseline = summaryWith(baselineMeasured, 50.7)

  const r = resolveOverall(summary, baseline)
  assert.equal(r.synthesised, true)
  assert.equal(r.deltaSuppressed, false)
  // synth bumped 30→43 covered in a 51-total bucket; expect a small positive
  // delta vs baseline's stored _overall (50.7).
  assert.ok(r.display > 50 && r.display < 55, `expected ~51%, got ${r.display}`)
  assert.equal(r.deltaAgainst, 50.7)
})

test('partial run with legacy baseline → delta suppressed, displays this run', () => {
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  summary._overall.stats.lines = 84.3
  const baseline = legacySummary({ 0: 30 }, 33.8)
  const r = resolveOverall(summary, baseline)
  assert.equal(r.synthesised, false)
  assert.equal(r.deltaSuppressed, true)
  assert.equal(r.partial, true)
  assert.equal(r.display, 84.3)
})

test('full run with legacy baseline → no synthesis, delta shown', () => {
  const measured = {}
  for (let i = 0; i < BUCKETS.length; i++) {
    measured[i] = { lines: { covered: 30, total: 100 } }
  }
  const summary = summaryWith(measured)
  summary._overall.stats.lines = 30.0
  const baseline = legacySummary({}, 25.0)
  const r = resolveOverall(summary, baseline)
  assert.equal(r.synthesised, false)
  assert.equal(r.deltaSuppressed, false)
  assert.equal(r.partial, false)
  assert.equal(r.display, 30.0)
  assert.equal(r.deltaAgainst, 25.0)
})

console.log('\nbuildBadgeJson')

test('badge uses synthesised value when baseline allows', () => {
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  summary._overall.stats.lines = 84.3 // bare partial-run value
  const baselineMeasured = { 0: { lines: { covered: 30, total: 51 } } }
  for (let i = 1; i < BUCKETS.length; i++) {
    baselineMeasured[i] = { lines: { covered: 50, total: 100 } }
  }
  const baseline = summaryWith(baselineMeasured)
  const badge = buildBadgeJson(summary, baseline)
  // Should NOT be the misleading 84.3% — should be the synthesised whole-
  // codebase number.
  assert.notEqual(badge.message, '84.3%')
  const value = Number(badge.message.replace('%', ''))
  assert.ok(value > 40 && value < 60, `expected ~50%, got ${badge.message}`)
})

test('badge falls back to bare overall when no baseline counts available', () => {
  const summary = summaryWith({ 0: { lines: { covered: 43, total: 51 } } })
  summary._overall.stats.lines = 84.3
  const baseline = legacySummary({}, 33.8)
  const badge = buildBadgeJson(summary, baseline)
  assert.equal(badge.message, '84.3%')
})

console.log('\nmergeReports')

const range = (l1, c1, l2, c2) => ({
  start: { line: l1, column: c1 },
  end: { line: l2, column: c2 },
})
const fn = (l1, c1, l2, c2) => ({ decl: range(l1, c1, l1, c1 + 1), loc: range(l1, c1, l2, c2) })

// 1 const a = () => {
// 2   one()
// 3   two()
// 4 }
// 5 const b = () => {
// 6   if (x) three()
// 7 }
const unitFile = () => ({
  statementMap: {
    0: range(2, 2, 2, null),
    1: range(3, 2, 3, null),
    2: range(6, 2, 6, null),
    3: range(6, 9, 6, null),
  },
  fnMap: { 0: fn(1, 10, 4, 1), 1: fn(5, 10, 7, 1) },
  branchMap: { 0: { type: 'if', locations: [range(6, 2, 6, null), { start: {}, end: {} }] } },
  s: { 0: 0, 1: 0, 2: 1, 3: 0 },
  f: { 0: 0, 1: 1 },
  b: { 0: [0, 1] },
})
// The minified bundle joins one() and two() into one statement, and the `if`
// into an expression whose right side is a branch.
const e2eFile = () => ({
  statementMap: { 0: range(2, 2, 3, 7), 1: range(6, 2, 6, 16) },
  fnMap: { 0: fn(1, 11, 4, 1), 1: fn(5, 11, 7, 1) },
  branchMap: { 0: { locations: [range(6, 9, 6, 16)] } },
  s: { 0: 4, 1: 2 },
  f: { 0: 4, 1: 2 },
  b: { 0: [0] },
})

for (const [os, root, sep] of [
  ['POSIX', '/repo', '/'],
  ['Windows', 'C:\\repo', '\\'],
]) {
  test(`a file in the unit and the e2e report counts once (${os} paths)`, () => {
    const absolute = [root, 'apps', 'pwa', 'src', 'x.ts'].join(sep)
    const unit = { [absolute]: unitFile() }
    const e2e = { 'apps/pwa/src/x.ts': e2eFile() }
    for (const reports of [[unit, e2e], [e2e, unit]]) {
      const merged = mergeReports(reports, root)
      assert.deepEqual(Object.keys(merged), ['apps/pwa/src/x.ts'])
      const { counts } = computeStats(merged)
      assert.deepEqual(counts.statements, { covered: 2, total: 4 })
      assert.deepEqual(counts.lines, { covered: 2, total: 3 })
      assert.deepEqual(counts.functions, { covered: 2, total: 2 })
      assert.deepEqual(counts.branches, { covered: 1, total: 2 })
    }
  })
}

test('code the e2e report does not show as run gets no count', () => {
  // 1 const f = (x) => (y) => {
  // 2   if (x) {
  // 3     a()
  // 4   } else {
  // 5     b()
  // 6   }
  // 7   if (DEV) c()
  // 8 }
  const unit = {
    statementMap: {
      0: range(2, 2, 6, null),
      1: range(3, 4, 3, null),
      2: range(5, 4, 5, null),
      3: range(7, 11, 7, null),
    },
    fnMap: { 0: fn(1, 10, 8, 1), 1: fn(1, 17, 8, 1) },
    branchMap: { 0: { type: 'if', locations: [range(2, 2, 6, null), range(4, 9, 6, null)] } },
    s: { 0: 0, 1: 0, 2: 0, 3: 0 },
    f: { 0: 0, 1: 0 },
    b: { 0: [0, 0] },
  }
  // Minified to `x ? a() : b()`; the DEV line is dropped, one function is left.
  const e2e = {
    statementMap: { 0: range(2, 2, 5, 7) },
    fnMap: { 0: fn(1, 10, 8, 1) },
    branchMap: { 0: { locations: [range(3, 4, 3, 7), range(5, 4, 5, 7)] } },
    s: { 0: 3 },
    f: { 0: 3 },
    b: { 0: [3, 0] },
  }
  const key = 'apps/pwa/src/x.ts'
  const merged = mergeReports([{ [key]: e2e }, { [key]: unit }])[key]
  assert.deepEqual(merged.s, { 0: 3, 1: 3, 2: 0, 3: 0 })
  assert.deepEqual(merged.b, { 0: [3, 0] })
  assert.deepEqual(merged.f, { 0: 3, 1: 0 })
})

test('a guard that never returned stays uncovered', () => {
  // 1 if (x) return
  // 2 a()
  const unit = {
    statementMap: { 0: range(1, 0, 1, null), 1: range(1, 7, 1, null), 2: range(2, 0, 2, null) },
    fnMap: {},
    branchMap: { 0: { type: 'if', locations: [range(1, 0, 1, null), { start: {}, end: {} }] } },
    s: { 0: 1, 1: 0, 2: 1 },
    f: {},
    b: { 0: [0, 1] },
  }
  // Minified to `x || a()`.
  const e2e = {
    statementMap: { 0: range(1, 0, 2, 3) },
    fnMap: {},
    branchMap: { 0: { locations: [range(1, 4, 1, 5), range(2, 0, 2, 3)] } },
    s: { 0: 3 },
    f: {},
    b: { 0: [3, 3] },
  }
  const key = 'apps/pwa/src/x.ts'
  const merged = mergeReports([{ [key]: unit }, { [key]: e2e }])[key]
  assert.deepEqual(merged.s, { 0: 4, 1: 0, 2: 4 })
  assert.deepEqual(merged.b, { 0: [0, 1] })
})

test('the drive letter may differ in case', () => {
  const report = { 'c:\\repo\\apps\\pwa\\src\\x.ts': unitFile() }
  assert.deepEqual(Object.keys(mergeReports([report], 'C:\\repo')), ['apps/pwa/src/x.ts'])
})

test('reports with the same entries add up by id', () => {
  const key = 'packages/niivue-react/src/x.ts'
  const merged = mergeReports([{ [key]: unitFile() }, { [key]: unitFile() }])
  assert.deepEqual(merged[key].s, { 0: 0, 1: 0, 2: 2, 3: 0 })
  assert.deepEqual(merged[key].b, { 0: [0, 2] })
})

test('built assets are not counted', () => {
  assert.deepEqual(mergeReports([{ 'localhost-4000/assets/index.css': e2eFile() }]), {})
})

console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed === 0 ? 0 : 1)

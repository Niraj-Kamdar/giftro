#!/usr/bin/env bun
// X-119: per-project coverage thresholds, enforced one project at a time.
//
//   bun test/coverage-check.mjs              # measure and compare
//   bun test/coverage-check.mjs --only unit  # one project while iterating
//   bun test/coverage-check.mjs --update     # raise floors to just below now
//
// Why not `coverage.thresholds` in vitest.config.ts: Vitest 4 accepts a
// `coverage` block on each project but checks its thresholds against the
// *merged* run. One low project would then be hidden by a high one, and the
// lowest threshold would govern every project. Running each project in its own
// process is the only way the number means what it says.
//
// The provider is istanbul because v8 coverage needs the Node inspector,
// which workerd does not implement -- the integration project cannot be
// measured with it at all.
//
// `--update` is a ratchet: it raises a floor to just below the current
// coverage and refuses to lower one. A drop is a regression to fix, not a new
// baseline. The floors live in test/coverage-thresholds.json.

import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const ROOT = join(import.meta.dirname, '..')
const FILE = join(import.meta.dirname, 'coverage-thresholds.json')
const VITEST = join(ROOT, 'node_modules', 'vitest', 'vitest.mjs')
const METRICS = ['lines', 'statements', 'functions', 'branches']

const { values } = parseArgs({
  options: {
    update: { type: 'boolean', default: false },
    only: { type: 'string' },
    help: { type: 'boolean', short: 'h', default: false },
  },
})

if (values.help) {
  console.log(`Usage: bun test/coverage-check.mjs [options]

  --only <project>  check one project (unit, integration, component, sdk)
  --update          raise floors to just below the measured coverage;
                    never lowers one
  -h, --help`)
  process.exit(0)
}

const config = JSON.parse(readFileSync(FILE, 'utf8'))
const projects = values.only ? [values.only] : Object.keys(config.projects)
const unknown = projects.filter((project) => !(project in config.projects))
if (unknown.length > 0) {
  console.error(`coverage-check: unknown project(s): ${unknown.join(', ')}`)
  process.exit(2)
}

const reports = mkdtempSync(join(tmpdir(), 'giftro-coverage-'))
const rows = []
let failed = false

for (const project of projects) {
  const directory = join(reports, project)
  console.log(`\ncoverage-check: ${project}`)
  const run = spawnSync(
    process.execPath,
    [
      VITEST,
      'run',
      '--project',
      project,
      '--coverage',
      '--coverage.provider=istanbul',
      '--coverage.reporter=json-summary',
      `--coverage.reportsDirectory=${directory}`,
    ],
    { cwd: ROOT, stdio: 'inherit' },
  )

  if (run.status !== 0) {
    rows.push({ project, error: `the test run exited with ${run.status}` })
    failed = true
    continue
  }

  const total = JSON.parse(readFileSync(join(directory, 'coverage-summary.json'), 'utf8')).total
  const measured = Object.fromEntries(METRICS.map((metric) => [metric, total[metric].pct]))
  const current = config.projects[project]
  const next = {}

  for (const metric of METRICS) {
    const pct = measured[metric]
    // Just below: floor, minus one more when the number is already an integer.
    const floor = Math.max(0, Math.floor(pct) - (Number.isInteger(pct) ? 1 : 0))
    // --update only ratchets up. Coverage that dropped keeps the old floor and
    // fails below, rather than quietly rewriting the baseline downwards.
    next[metric] = values.update ? Math.max(current[metric] ?? 0, floor) : (current[metric] ?? 0)
    if (pct < next[metric]) failed = true
  }

  if (values.update) config.projects[project] = next
  rows.push({ project, measured, thresholds: next })
}

rmSync(reports, { recursive: true, force: true })

if (values.update) {
  config.updated = new Date().toISOString().slice(0, 10)
  writeFileSync(FILE, `${JSON.stringify(config, null, 2)}\n`)
}

console.log('\ncoverage-check:')
for (const row of rows) {
  if (row.error) {
    console.log(`  ${row.project.padEnd(12)} FAILED - ${row.error}`)
    continue
  }
  const cells = METRICS.map(
    (metric) => `${metric} ${row.measured[metric].toFixed(1)}% (min ${row.thresholds[metric]}%)`,
  )
  const ok = METRICS.every((metric) => row.measured[metric] >= row.thresholds[metric])
  console.log(`  ${row.project.padEnd(12)} ${ok ? 'ok  ' : 'FAIL'} ${cells.join(' · ')}`)
}

if (failed) {
  console.error(
    '\ncoverage-check: a project is below its floor. Add tests, or if the drop is',
  )
  console.error('deliberate (deleted code), adjust test/coverage-thresholds.json by hand.')
  process.exit(1)
}
console.log('\ncoverage-check: every project is at or above its floor.')

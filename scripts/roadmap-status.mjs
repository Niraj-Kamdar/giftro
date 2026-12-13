#!/usr/bin/env bun
// Roadmap progress reporter.
//
// docs/roadmap.md is the source of truth for WHAT is planned; the JSON file is
// the source of truth for what is DONE. Keeping them separate means the plan
// can be edited without rewriting a giant checklist, and the status file stays
// machine-readable for CI or a dashboard.
//
//   bun run roadmap          summary
//   bun run roadmap --json   machine-readable summary
//   bun run roadmap --list   every remaining ID

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const ROOT = resolve(import.meta.dir, '..')
const ROADMAP = resolve(ROOT, 'docs/roadmap.md')
const STATUS = resolve(ROOT, 'docs/roadmap-status.json')

const roadmapText = readFileSync(ROADMAP, 'utf8')
const planned = [...roadmapText.matchAll(/^\|\s*((?:F|X)-\d{3})\s*\|/gm)].map((m) => m[1])

const status = JSON.parse(readFileSync(STATUS, 'utf8'))
const done = new Set(status.done ?? [])
const inProgress = new Set(status.in_progress ?? [])
const blocked = status.blocked ?? {}
const partial = status.partial ?? {}

const plannedSet = new Set(planned)
if (plannedSet.size !== planned.length) {
  const dupes = planned.filter((id, i) => planned.indexOf(id) !== i)
  console.error(`roadmap.md contains duplicate IDs: ${[...new Set(dupes)].join(', ')}`)
  process.exit(1)
}

const unknown = [...done, ...inProgress, ...Object.keys(blocked), ...Object.keys(partial)].filter(
  (id) => !plannedSet.has(id),
)
if (unknown.length > 0) {
  console.error(`status references IDs that are not in roadmap.md: ${unknown.join(', ')}`)
  process.exit(1)
}

const overlap = [...done].filter((id) => inProgress.has(id) || id in partial)
if (overlap.length > 0) {
  console.error(`IDs marked both done and in progress: ${overlap.join(', ')}`)
  process.exit(1)
}

const remaining = planned.filter((id) => !done.has(id))
const count = (predicate) => planned.filter(predicate).length
const summary = {
  updated: status.updated ?? null,
  planned: planned.length,
  done: done.size,
  in_progress: inProgress.size,
  blocked: Object.keys(blocked).length,
  partial: Object.keys(partial).length,
  remaining: remaining.length,
  by_kind: {
    features: { planned: count((id) => id.startsWith('F-')), done: [...done].filter((id) => id.startsWith('F-')).length },
    fixes: { planned: count((id) => id.startsWith('X-')), done: [...done].filter((id) => id.startsWith('X-')).length },
  },
  percent: planned.length === 0 ? 0 : Math.round((done.size / planned.length) * 1000) / 10,
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(summary, null, 2))
  process.exit(0)
}

if (process.argv.includes('--list')) {
  for (const id of remaining) console.log(done.has(id) ? '' : id)
  process.exit(0)
}

console.log(`Roadmap ${summary.percent}% done (${summary.done}/${summary.planned})`)
console.log(`  features ${summary.by_kind.features.done}/${summary.by_kind.features.planned}`)
console.log(`  fixes    ${summary.by_kind.fixes.done}/${summary.by_kind.fixes.planned}`)
console.log(`  in progress ${summary.in_progress}, blocked ${summary.blocked}, partial ${summary.partial}, remaining ${summary.remaining}`)
for (const [id, reason] of Object.entries(blocked)) console.log(`  blocked ${id}: ${reason}`)
for (const [id, reason] of Object.entries(partial)) console.log(`  partial ${id}: ${reason}`)

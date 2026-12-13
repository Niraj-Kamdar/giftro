#!/usr/bin/env bun
// Dependency audit for CI.
//
// `bun audit` alone fails for the whole lockfile, which at the time this
// landed already had dozens of advisories in transitive chains (mostly build
// and dev tooling). A check that is red before the first pull request teaches
// people to ignore it. This compares against a committed baseline instead:
// only high and critical advisories are considered, a known one is reported,
// and a new one fails the build.
//
// Removing an entry from scripts/audit-baseline.json is how an advisory stops
// being accepted - usually once dependabot lands the fix.

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const BASELINE_PATH = join(import.meta.dirname, 'audit-baseline.json')
const SEVERITIES = new Set(['high', 'critical'])

let raw = ''
try {
  raw = execFileSync('bun', ['audit', '--json'], { encoding: 'utf8' })
} catch (error) {
  // A non-zero exit just means the audit found something; the JSON report is
  // still on stdout. A missing report is handled below.
  raw = error.stdout ?? ''
}

let report
try {
  report = JSON.parse(raw)
} catch {
  console.error('dependency-audit: could not read `bun audit --json` output.')
  process.exit(1)
}

const baseline = new Set(JSON.parse(readFileSync(BASELINE_PATH, 'utf8')))

/** GHSA id -> the packages it was reported against, for one line each. */
const found = new Map()
for (const [pkg, advisories] of Object.entries(report)) {
  for (const advisory of advisories) {
    if (!SEVERITIES.has(advisory.severity)) continue

    const id = advisory.url.split('/').pop()
    const entry = found.get(id) ?? {
      id,
      severity: advisory.severity,
      title: advisory.title,
      packages: [],
    }
    entry.packages.push(pkg)
    found.set(id, entry)
  }
}

const fresh = [...found.values()].filter((entry) => !baseline.has(entry.id))
const fixed = [...baseline].filter((id) => !found.has(id))

for (const entry of [...found.values()].sort((a, b) => b.severity.localeCompare(a.severity))) {
  const status = baseline.has(entry.id) ? 'known' : 'NEW  '
  console.log(`${status} ${entry.severity.padEnd(8)} ${entry.id}  ${entry.packages.join(', ')}`)
  console.log(`      ${entry.title}`)
}

if (fixed.length > 0) {
  console.log(
    `\n${fixed.length} baseline advisor${fixed.length === 1 ? 'y is' : 'ies are'} no longer reported: ` +
      `remove ${fixed.join(', ')} from ${BASELINE_PATH}.`,
  )
}

console.log(
  `\n${found.size} high/critical advisor${found.size === 1 ? 'y' : 'ies'} ` +
    `(${baseline.size} accepted in the baseline).`,
)

if (fresh.length > 0) {
  console.error(
    `\n${fresh.length} new high/critical advisor${fresh.length === 1 ? 'y' : 'ies'} not in the baseline.`,
  )
  process.exit(1)
}

console.log('No new high/critical advisories.')

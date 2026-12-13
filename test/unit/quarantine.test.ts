/**
 * X-121: the flake quarantine policy, enforced.
 *
 * docs/testing.md says a flaky test is quarantined -- skipped with a marker,
 * never deleted and never silently retried -- and that an entry must expire so
 * it gets looked at. A policy nobody checks is a paragraph. This checks:
 *
 *   - every `.skip(` / `.todo(` in the test sources carries a
 *     `quarantine: Q-xxx` marker on the same or the previous line;
 *   - every marker names an entry in test/quarantine.json, and every entry is
 *     actually used (no stale records);
 *   - an entry has an owner, an issue, a reason, and a bounded expiry date
 *     that has not passed.
 *
 * `skipIf` is not matched: it is a conditional test, not a disabled one.
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const ROOT = join(import.meta.dirname, '../..')
const REGISTRY = join(ROOT, 'test/quarantine.json')
const MAX_DAYS = 21
const TODAY = new Date().toISOString().slice(0, 10)

type Entry = {
  id: string
  test: string
  reason: string
  issue: string
  owner: string
  since: string
  expires: string
}

const registry = JSON.parse(readFileSync(REGISTRY, 'utf8')) as { entries: Entry[] }

/** Every `*.test.ts(x)` file in the projects that run in this repo. */
function testFiles(dir = ROOT): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (['node_modules', 'dist', '.git', '.wrangler', '.astro', 'e2e'].includes(entry.name)) {
      return []
    }
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return testFiles(path)
    return /\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** A skip in a comment is prose, not a skipped test. */
function isComment(line: string): boolean {
  const trimmed = line.trim()
  return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')
}

const SKIP = /\.(?:skip|todo)\(/
const MARKER = /quarantine: (Q-\d{3})/

/** Every skip occurrence, with the quarantine id it points at (or null). */
function skips() {
  const found: { file: string; line: number; id: string | null; text: string }[] = []

  for (const file of testFiles()) {
    const lines = readFileSync(file, 'utf8').split('\n')
    lines.forEach((text, index) => {
      if (isComment(text) || !SKIP.test(text)) return
      const marker = MARKER.exec(text) ?? MARKER.exec(lines[index - 1] ?? '')
      found.push({
        file: file.slice(ROOT.length + 1),
        line: index + 1,
        id: marker?.[1] ?? null,
        text: text.trim(),
      })
    })
  }
  return found
}

function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000)
}

describe('flake quarantine registry', () => {
  it('uses unique, well-formed ids and names a real test file', () => {
    const ids = registry.entries.map((entry) => entry.id)
    expect(new Set(ids).size).toBe(ids.length)

    for (const entry of registry.entries) {
      expect(entry.id).toMatch(/^Q-\d{3}$/)
      expect(entry.test).toContain(' > ')
      expect(existsSync(join(ROOT, entry.test.split(' > ')[0]))).toBe(true)
      for (const field of ['reason', 'issue', 'owner'] as const) {
        expect(entry[field], `${entry.id} has no ${field}`).toBeTruthy()
      }
    }
  })

  it('keeps every quarantine bounded and current', () => {
    for (const entry of registry.entries) {
      expect(entry.since).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.expires).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(entry.since <= TODAY, `${entry.id} starts in the future`).toBe(true)
      // The whole point: quarantine is temporary. An expired entry fails here
      // until somebody fixes the test or re-justifies it in the registry.
      expect(entry.expires >= TODAY, `${entry.id} expired on ${entry.expires}`).toBe(true)
      expect(daysBetween(entry.since, entry.expires)).toBeGreaterThan(0)
      expect(daysBetween(entry.since, entry.expires)).toBeLessThanOrEqual(MAX_DAYS)
    }
  })

  it('marks every skipped test and marks nothing else', () => {
    const found = skips()
    const registered = new Set(registry.entries.map((entry) => entry.id))

    const unmarked = found.filter((skip) => skip.id === null)
    expect(
      unmarked,
      'Add `// quarantine: Q-xxx` and a test/quarantine.json entry, or fix the test.',
    ).toEqual([])

    const unknown = found.filter((skip) => skip.id !== null && !registered.has(skip.id))
    expect(unknown, 'The marker names an id that is not in test/quarantine.json.').toEqual([])

    const used = new Set(found.map((skip) => skip.id))
    const stale = registry.entries.filter((entry) => !used.has(entry.id)).map((entry) => entry.id)
    expect(stale, 'These entries no longer quarantine anything; remove them.').toEqual([])
  })
})

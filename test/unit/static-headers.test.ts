/**
 * Static assets do not pass through the Worker's middleware in production, so
 * `public/_headers` carries the same policy for them. That is two copies of one
 * policy, which is only acceptable if drift is a test failure rather than a
 * silent gap on exactly the pages nobody re-checks.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { securityHeaders } from '../../src/lib/security/headers'

const TEXT = readFileSync(join(import.meta.dirname, '../../public/_headers'), 'utf8')

/** Parses the `_headers` file into `{ '/*': { header: value } }`. */
function rules(text: string): Record<string, Record<string, string>> {
  const parsed: Record<string, Record<string, string>> = {}
  let current: Record<string, string> | null = null

  for (const line of text.split('\n')) {
    if (!line.trim() || line.trim().startsWith('#')) continue

    if (!line.startsWith(' ')) {
      current = {}
      parsed[line.trim()] = current
      continue
    }

    const match = /^\s+([^:]+):\s*(.*)$/.exec(line)
    if (match && current) current[match[1].trim().toLowerCase()] = match[2].trim()
  }

  return parsed
}

describe('public/_headers', () => {
  it('matches the production policy middleware serves', () => {
    const expected = Object.fromEntries(
      Object.entries(securityHeaders({ dev: false, prod: true })).map(([name, value]) => [
        name.toLowerCase(),
        value,
      ]),
    )

    expect(rules(TEXT)['/*']).toEqual(expected)
  })

  it('still covers every path', () => {
    expect(Object.keys(rules(TEXT))).toContain('/*')
  })

  it('leaves /_astro to the adapter, which injects the immutable rule at build', () => {
    // A Cache-Control here that matched /_astro would make the adapter skip its
    // injection (two merged Cache-Control values are worse than none), so the
    // absence is the thing worth pinning.
    expect(rules(TEXT)['/_astro/*']).toBeUndefined()
  })

  it('caches the fingerprinted font subsets forever', () => {
    expect(rules(TEXT)['/fonts/*.woff2']?.['cache-control']).toBe(
      'public, max-age=31536000, immutable',
    )
  })
})

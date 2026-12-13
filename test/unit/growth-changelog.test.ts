/**
 * F-113: the changelog page is only as truthful as this parser. The real
 * CHANGELOG.md is parsed too, so a Keep-a-Changelog edit that the parser stops
 * understanding fails here rather than rendering a half-empty page.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { parseChangelog } from '../../src/lib/growth/changelog'

const SAMPLE = `# Changelog

All notable changes.

## [Unreleased]

### Added

- CI on every push.
- Waitlist capture, which is a long entry
  that wraps onto a second line.

## [2.0.0] - 2026-12-13

### Removed

- The v1 SPA.

[Unreleased]: https://example.com/compare
[2.0.0]: https://example.com/2
`

describe('parseChangelog', () => {
  it('separates the intro from the releases, dropping the document title', () => {
    const changelog = parseChangelog(SAMPLE)
    expect(changelog.intro).toEqual(['All notable changes.'])
    expect(changelog.releases.map((release) => release.version)).toEqual([
      'Unreleased',
      '2.0.0',
    ])
  })

  it('reads the date only when the heading has one', () => {
    const [unreleased, released] = parseChangelog(SAMPLE).releases
    expect(unreleased.date).toBeNull()
    expect(released.date).toBe('2026-12-13')
  })

  it('groups items by section and joins wrapped bullets', () => {
    const [unreleased] = parseChangelog(SAMPLE).releases
    expect(unreleased.sections).toHaveLength(1)
    expect(unreleased.sections[0].title).toBe('Added')
    expect(unreleased.sections[0].items).toEqual([
      'CI on every push.',
      'Waitlist capture, which is a long entry that wraps onto a second line.',
    ])
  })

  it('does not swallow the trailing link definitions', () => {
    const changelog = parseChangelog(SAMPLE)
    const last = changelog.releases[changelog.releases.length - 1]
    const items = last.sections.flatMap((section) => section.items)
    expect(items).toEqual(['The v1 SPA.'])
  })

  it('parses the repository changelog', () => {
    const source = readFileSync(join(import.meta.dirname, '../../CHANGELOG.md'), 'utf8')
    const changelog = parseChangelog(source)
    expect(changelog.releases.length).toBeGreaterThanOrEqual(2)
    expect(changelog.releases[0].version).toBe('Unreleased')
    expect(changelog.releases.some((release) => release.version === '2.0.0')).toBe(true)
    expect(changelog.releases[0].sections.length).toBeGreaterThan(0)
  })
})

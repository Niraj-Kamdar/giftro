/**
 * robots.txt against the real route list.
 *
 * The file is served as a static asset, so nothing at runtime notices when it
 * drifts from `src/pages`. This pins both halves: the exact directive list (so
 * adding a private surface is a deliberate edit here too) and the resulting
 * decision for representative paths, using robots' own matching rules rather
 * than a substring check.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const TEXT = readFileSync(join(import.meta.dirname, '../../public/robots.txt'), 'utf8')

type Rule = { pattern: string; allow: boolean }

function parse(text: string): { allow: string[]; disallow: string[]; sitemap: string | null } {
  const allow: string[] = []
  const disallow: string[] = []
  let sitemap: string | null = null

  for (const raw of text.split('\n')) {
    const line = raw.trim()
    if (!line || line.startsWith('#')) continue
    const [key, ...rest] = line.split(':')
    const value = rest.join(':').trim()

    if (key.toLowerCase() === 'allow') allow.push(value)
    if (key.toLowerCase() === 'disallow') disallow.push(value)
    if (key.toLowerCase() === 'sitemap') sitemap = value
  }

  return { allow, disallow, sitemap }
}

const rules = parse(TEXT)

/** robots patterns support `*` and a trailing `$`, nothing else. */
function matches(pattern: string, path: string): boolean {
  const anchored = pattern.endsWith('$')
  const body = anchored ? pattern.slice(0, -1) : pattern
  const regex = new RegExp(
    `^${body
      .split('*')
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
      .join('.*')}${anchored ? '$' : ''}`,
  )
  return regex.test(path)
}

/** Longest matching rule wins; on a tie Allow wins, as crawlers do. */
function allowed(path: string): boolean {
  const candidates: Rule[] = [
    ...rules.allow.map((pattern) => ({ pattern, allow: true })),
    ...rules.disallow.map((pattern) => ({ pattern, allow: false })),
  ].filter((rule) => matches(rule.pattern, path))

  candidates.sort((a, b) => b.pattern.length - a.pattern.length || Number(b.allow) - Number(a.allow))
  return candidates[0]?.allow ?? true
}

describe('public/robots.txt', () => {
  it('pins the intended directives', () => {
    expect(rules.allow).toEqual(['/'])
    expect(rules.disallow).toEqual([
      '/new',
      '/app',
      '/admin',
      '/settings',
      '/*/edit',
      '/api',
    ])
    expect(rules.sitemap).toBe('https://giftro.fun/sitemap.xml')
  })

  it.each([
    '/',
    '/blogs',
    '/blogs/a-post',
    '/orgs',
    '/orgs/superteam-th',
    '/events',
    '/events/abc',
    '/help',
    '/help/minting',
    '/discover',
    '/skills',
    '/skills/rust',
    '/niraj',
    '/random',
    '/methodology',
    '/privacy',
    '/terms',
  ])('lets a crawler index %s', (path) => {
    expect(allowed(path)).toBe(true)
  })

  it.each([
    '/new',
    '/app',
    '/app/anything',
    '/admin',
    '/admin/',
    '/settings',
    '/settings/link-wallet',
    '/niraj/edit',
    '/api',
    '/api/search',
    '/api/admin/stats',
  ])('keeps a crawler out of %s', (path) => {
    expect(allowed(path)).toBe(false)
  })
})

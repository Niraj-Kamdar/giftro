/**
 * X-120: the 500-page routing fix must stay fixed.
 *
 * The bug was not in code that can be called: without a page matching "/500",
 * Astro's error fallback fell through to `[handle].astro`'s single-segment
 * catch-all and rendered a server error as an "unclaimed handle" page for
 * whatever path failed (commit 54054d7). The fix was the *existence* of
 * `src/pages/500.astro`, so that is what this pins -- plus the two reserved
 * handles that stop a profile from ever shadowing either error page.
 *
 * A unit test rather than an integration one because nothing here is a
 * request: it is the route table's shape, and booting a Worker to assert a
 * file exists would only make the failure slower to find.
 */

import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RESERVED_HANDLES } from '../../src/lib/validation/handle'

const PAGES = join(import.meta.dirname, '../../src/pages')

describe('error pages vs the [handle] catch-all', () => {
  it('has a top-level 500 page, so an uncaught error cannot fall through to a profile', () => {
    // The regression is exactly this file going away.
    expect(existsSync(join(PAGES, '500.astro'))).toBe(true)
    expect(existsSync(join(PAGES, '404.astro'))).toBe(true)
  })

  it('reserves 404 and 500, so no profile can shadow either', () => {
    expect(RESERVED_HANDLES.has('404')).toBe(true)
    expect(RESERVED_HANDLES.has('500')).toBe(true)
  })

  it('renders the failing path on the 500 page, unindexed', () => {
    const source = readFileSync(join(PAGES, '500.astro'), 'utf8')

    // The path is what makes the page useful in a bug report; noindex keeps a
    // transient error out of search results.
    expect(source).toContain('Astro.url.pathname')
    expect(source).toContain('noindex')
    expect(source).toContain('500')
  })
})

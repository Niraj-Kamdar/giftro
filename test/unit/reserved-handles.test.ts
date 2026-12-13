/**
 * Every top-level route must be reserved as a handle.
 *
 * `/src/pages` has both a `[handle]` catch-all and a growing set of real
 * top-level routes, so a new page silently shadows that handle forever: the
 * profile exists in D1 and simply never renders. This scans the directory
 * rather than listing routes by hand, so adding `src/pages/foo.astro` without
 * adding `foo` to RESERVED_HANDLES fails here instead of in production.
 *
 * The mapping is curated only at the edges: `index.astro` is `/` and
 * `[handle]` is the catch-all itself, so neither claims a segment a handle
 * could have.
 */

import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RESERVED_HANDLES } from '../../src/lib/validation/handle'

const PAGES_DIR = join(import.meta.dirname, '../../src/pages')

const NOT_A_TOP_LEVEL_SEGMENT = new Set(['index.astro', '[handle]'])

/** `sitemap.xml.ts` → `sitemap`, `terms.astro` → `terms`, `admin/` → `admin`. */
function topLevelRouteSegments(): string[] {
  return readdirSync(PAGES_DIR)
    .filter((entry) => !NOT_A_TOP_LEVEL_SEGMENT.has(entry))
    .filter((entry) => !entry.startsWith('['))
    .map((entry) => entry.split('.')[0])
}

describe('top-level routes vs RESERVED_HANDLES', () => {
  it('reserves every top-level route segment that could shadow a handle', () => {
    const segments = topLevelRouteSegments()
    // The scan should see the real routes; an empty list would pass vacuously.
    expect(segments).toEqual(expect.arrayContaining(['api', 'app', 'admin', 'new']))

    const unreserved = segments.filter((segment) => !RESERVED_HANDLES.has(segment))
    expect(
      unreserved,
      `Add these to RESERVED_HANDLES in src/lib/validation/handle.ts: ${unreserved.join(', ')}`,
    ).toEqual([])
  })
})

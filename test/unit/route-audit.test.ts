/**
 * X-049: an audit of 404 vs the `[handle]` catch-all, kept as a test.
 *
 * `/src/pages` has one dynamic single-segment route (`[handle].astro`) and a
 * growing set of static top-level routes. Two things can go wrong and neither
 * is visible from a request test that needs a Worker:
 *
 *   - a new top-level page (or a second dynamic route) claims a segment the
 *     catch-all also claims, so a profile or a page silently wins by luck of
 *     precedence;
 *   - a nested catch-all under `[handle]/` swallows every second segment, so
 *     `/<handle>/anything` stops being a plain 404.
 *
 * The audit also pins the two answers that make the catch-all safe: a miss is
 * a 404 (not a 200 "unclaimed" page), and a static file in `public/` can never
 * collide with a claimable handle.
 */

import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { RESERVED_HANDLES, validateHandle } from '../../src/lib/validation/handle'

const ROOT = join(import.meta.dirname, '../..')
const PAGES = join(ROOT, 'src/pages')
const PUBLIC = join(ROOT, 'public')

const topLevel = readdirSync(PAGES)

describe('404 vs the [handle] catch-all', () => {
  it('has exactly one top-level dynamic segment, so no path has two claimants', () => {
    const dynamic = topLevel.filter((entry) => entry.startsWith('['))
    // The catch-all file and the directory that holds its subroutes.
    expect(dynamic).toEqual(['[handle]', '[handle].astro'])
    const segments = dynamic.map((entry) => /^\[([^\]]+)\]/.exec(entry)![1])
    expect(new Set(segments)).toEqual(new Set(['handle']))
  })

  it('keeps the catch-all to one segment: every route under [handle]/ is static', () => {
    // A `[tab].astro` here would turn /<handle>/anything into a second catch-all.
    expect(readdirSync(join(PAGES, '[handle]')).sort()).toEqual(['edit.astro', 'manage.astro'])
  })

  it('reserves every top-level page segment', () => {
    const segments = topLevel
      .filter((entry) => entry !== 'index.astro' && entry !== '[handle].astro')
      .filter((entry) => !entry.startsWith('['))
      .map((entry) => entry.split('.')[0])

    // An empty scan would pass vacuously; these are definitely real routes.
    expect(segments).toEqual(expect.arrayContaining(['api', 'app', 'admin', 'blogs']))
    expect(segments.filter((segment) => !RESERVED_HANDLES.has(segment))).toEqual([])
  })

  it('answers a missing profile with 404, never a 200 unclaimed page', () => {
    const source = readFileSync(join(PAGES, '[handle].astro'), 'utf8')
    expect(source).toMatch(/if \(!profile\) \{[\s\S]{0,80}Astro\.response\.status = 404/)
  })

  it('serves the error pages from their own routes', () => {
    // The 500 regression (X-120) was the absence of this file: without it a
    // server error fell through to the catch-all and read as "unclaimed".
    expect(topLevel).toEqual(expect.arrayContaining(['404.astro', '500.astro']))
    expect(RESERVED_HANDLES.has('404')).toBe(true)
    expect(RESERVED_HANDLES.has('500')).toBe(true)
  })

  it('never lets a single-segment public file collide with a claimable handle', () => {
    const files = readdirSync(PUBLIC, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)

    // `robots.txt`, `sw.js`, `manifest.webmanifest` … none is a legal handle,
    // and the static layer answers first anyway. If one ever is legal, it has
    // to be reserved or the catch-all and the asset disagree about the path.
    const claimable = files.filter((name) => validateHandle(name).ok)
    expect(claimable.filter((name) => !RESERVED_HANDLES.has(name))).toEqual([])
  })
})

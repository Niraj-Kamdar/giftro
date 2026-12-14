/**
 * Close alternatives for a handle somebody wanted and cannot have.
 *
 * Pure and shared by onboarding and the landing claim bar: the caller decides
 * *when* to show these (taken, or reserved), and this decides *what* to try.
 * Every candidate is put through `validateHandle` before it is returned, so a
 * suggestion can never be reserved, too short, too long or malformed -- the
 * one thing a suggestion list must not do is offer a handle that would then be
 * rejected by the very form that suggested it.
 *
 * Availability is deliberately NOT decided here: that is a database read, and
 * the caller asks the existing `/api/handle/:handle` endpoint for each of
 * these. This module only promises that every candidate is worth asking about.
 */

import {
  HANDLE_MAX_LENGTH,
  HANDLE_MIN_LENGTH,
  normalizeHandle,
  validateHandle,
} from '../validation/handle'

/**
 * The suffixes, in the order they are offered. Three is the useful number:
 * a person picks one, and a longer list would be a search result rather than
 * a nudge.
 */
export const HANDLE_SUGGESTION_SUFFIXES = ['-dev', '-sol', '2'] as const

/** Leaves room for the suffix, and never ends the stem on a hyphen. */
function withSuffix(base: string, suffix: string): string {
  const room = HANDLE_MAX_LENGTH - suffix.length
  const stem = base.slice(0, room).replace(/-+$/, '')
  if (stem.length < HANDLE_MIN_LENGTH) return ''
  return `${stem}${suffix}`
}

/**
 * Valid, non-reserved alternatives to `raw`, in preference order, excluding
 * `raw` itself and any duplicates. Empty when nothing sensible can be built --
 * an input with characters no handle may contain, for instance.
 */
export function suggestHandleCandidates(raw: string): string[] {
  // Edge hyphens are trimmed rather than kept: the input may be mid-typing
  // (`niraj-`) and a suffix appended to that would be invalid every time.
  const base = normalizeHandle(raw).replace(/^-+|-+$/g, '')
  if (!base) return []

  const seen = new Set<string>([base])
  const suggestions: string[] = []

  for (const suffix of HANDLE_SUGGESTION_SUFFIXES) {
    const candidate = withSuffix(base, suffix)
    if (!candidate || seen.has(candidate)) continue
    seen.add(candidate)

    const checked = validateHandle(candidate)
    if (checked.ok) suggestions.push(checked.handle)
  }

  return suggestions
}

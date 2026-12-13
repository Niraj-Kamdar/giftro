/**
 * Free-form profile sections (F-007), resolved from the stored JSON.
 *
 * Same contract as `appearance` and `banner_config`: `profile.sections` is an
 * opaque column, so nothing reading it may assume a shape. The API validates
 * what it writes today, but a row can predate that validation or be edited by
 * hand, so every field is re-checked here -- lengths capped, links re-run
 * through the scheme allowlist, non-strings dropped -- and a malformed section
 * is skipped rather than allowed to throw inside the sheet's render.
 *
 * Pure. No React, no D1.
 */

import {
  MAX_SECTION_BODY,
  MAX_SECTION_LINKS,
  MAX_SECTION_LINK_LABEL,
  MAX_SECTION_TITLE,
  MAX_SECTION_URL,
  MAX_SECTIONS,
  type ProfileSection,
  type SectionLink,
} from '../validation/profile'
import { safeHttpUrl, safeMediaUrl } from '../validation/url'

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

function text(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed.slice(0, max) : null
}

function resolveLinks(value: unknown): SectionLink[] {
  if (!Array.isArray(value)) return []

  const links: SectionLink[] = []
  for (const entry of value.slice(0, MAX_SECTION_LINKS)) {
    const raw = record(entry)
    const label = text(raw.label, MAX_SECTION_LINK_LABEL)
    const url = safeHttpUrl(text(raw.url, MAX_SECTION_URL))
    if (label && url) links.push({ label, url })
  }
  return links
}

/** Whatever is in the column, as the list the sheet can render. */
export function resolveSections(stored: unknown): ProfileSection[] {
  if (!Array.isArray(stored)) return []

  const sections: ProfileSection[] = []
  for (const entry of stored.slice(0, MAX_SECTIONS)) {
    const raw = record(entry)
    const title = text(raw.title, MAX_SECTION_TITLE)
    // A section with no heading has nothing to render -- it is the one field
    // the editor requires, so its absence means the row is malformed.
    if (!title) continue

    sections.push({
      title,
      body: text(raw.body, MAX_SECTION_BODY),
      links: resolveLinks(raw.links),
      mediaUrl: safeMediaUrl(text(raw.mediaUrl, MAX_SECTION_URL)),
    })
  }
  return sections
}

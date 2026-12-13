/**
 * F-113: the public changelog.
 *
 * CHANGELOG.md is imported as raw text at build time (Vite's `?raw`), so the
 * page is static, needs no runtime filesystem and can never drift from the
 * file in the repo. This parser turns Keep-a-Changelog into data the Astro
 * page renders as plain elements -- no HTML from the file is ever trusted, so
 * there is no sanitizer to get wrong.
 */

export type ChangelogSection = {
  title: string
  items: string[]
}

export type ChangelogRelease = {
  version: string
  /** `YYYY-MM-DD` when the heading carried one. */
  date: string | null
  sections: ChangelogSection[]
}

export type Changelog = {
  intro: string[]
  releases: ChangelogRelease[]
}

const RELEASE = /^##\s+(.*)$/
const SECTION = /^###\s+(.*)$/
const ITEM = /^[-*]\s+(.*)$/
const REFERENCE = /^\[[^\]]+\]:\s/

/** `[2.0.0] - 2026-12-13` → version and date; `[Unreleased]` → no date. */
function parseReleaseHeading(heading: string): { version: string; date: string | null } {
  const match = /^\[?([^\]]+?)\]?(?:\s+-\s+(\d{4}-\d{2}-\d{2}))?\s*$/.exec(heading.trim())
  if (!match) return { version: heading.trim(), date: null }
  return { version: match[1], date: match[2] ?? null }
}

export function parseChangelog(markdown: string): Changelog {
  const intro: string[] = []
  const releases: ChangelogRelease[] = []

  let release: ChangelogRelease | null = null
  let section: ChangelogSection | null = null
  /** The item a wrapped line continues. */
  let openItem: { list: string[]; index: number } | null = null

  const closeItem = () => {
    openItem = null
  }

  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trimEnd()

    const releaseMatch = RELEASE.exec(line)
    if (releaseMatch) {
      const { version, date } = parseReleaseHeading(releaseMatch[1])
      release = { version, date, sections: [] }
      releases.push(release)
      section = null
      closeItem()
      continue
    }

    if (!release) {
      // The document's own "# Changelog" title is redundant: the page has one.
      if (line.trim() && !/^#\s/.test(line.trim())) intro.push(line.trim())
      continue
    }

    const sectionMatch = SECTION.exec(line)
    if (sectionMatch) {
      section = { title: sectionMatch[1].trim(), items: [] }
      release.sections.push(section)
      closeItem()
      continue
    }

    // The trailing link definitions belong to the document, not the last item.
    if (REFERENCE.test(line.trim())) {
      closeItem()
      continue
    }

    const itemMatch = ITEM.exec(line.trim())
    if (itemMatch && section) {
      section.items.push(itemMatch[1].trim())
      openItem = { list: section.items, index: section.items.length - 1 }
      continue
    }

    // A wrapped bullet: Keep-a-Changelog entries are often two lines.
    if (openItem && line.trim() && !line.startsWith('#')) {
      openItem.list[openItem.index] = `${openItem.list[openItem.index]} ${line.trim()}`.trim()
      continue
    }

    if (!line.trim()) closeItem()
  }

  return { intro, releases }
}

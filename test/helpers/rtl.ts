/**
 * The RTL direction scanner behind `test/unit/rtl-guard.test.ts`.
 *
 * Kept in helpers rather than in the test so component tests can apply the
 * same judgement to rendered markup: a class that is physical in source is
 * just as physical after React renders it.
 */

import { readdirSync, statSync } from 'node:fs'
import { join, sep } from 'node:path'

/** Repo root, resolved from this file: test/helpers → ../.. */
export const ROOT = join(import.meta.dirname, '../..')

/**
 * What the RTL audit owns: the shared chrome and every surface the change is
 * responsible for. Directories are walked; files are read as-is.
 */
export const AUDITED = [
  'src/index.css',
  'src/components/UtilityDock.tsx',
  'src/components/sheet',
  'src/components/forms',
  'src/components/landing',
  'src/components/app',
  'src/components/editor',
  'src/components/search',
  'src/components/mint',
  'src/pages/index.astro',
  'src/pages/new.astro',
  'src/pages/blogs',
  'src/pages/events',
  'src/pages/orgs',
  'src/pages/skills',
  'src/pages/leaderboard.astro',
  'src/pages/places.astro',
  'src/pages/orgs.astro',
] as const

/** Files that can carry markup, classes or style declarations. */
const EXTENSIONS = new Set(['.ts', '.tsx', '.css', '.astro'])

export type Exception = {
  /** Path relative to the repo root, with forward slashes. */
  file: string
  /** The exact matched token, e.g. `left-1/2`. */
  token: string
  /** Why this one is genuinely physical. Required, not optional. */
  reason: string
}

/**
 * Genuine exceptions. Empty today: every physical token the audit found was
 * convertible. The shape is here so the next one is a reviewed, explained
 * entry rather than a silently ignored hit. A centering idiom such as
 * `left-1/2 -translate-x-1/2` is the canonical example: it is symmetric, and
 * `start-1/2` would move it off centre under RTL.
 */
export const EXCEPTIONS: Exception[] = []

export type Hit = { file: string; line: number; token: string }

/**
 * Token families that flip meaning with the writing direction. Each pattern is
 * anchored on a non-word boundary so `border-lavender-500` is not read as
 * `border-l`, and `rounded-lg` is not read as `rounded-l`.
 */
const UTILITY_PATTERNS: readonly RegExp[] = [
  // Side spacing: ml-4, -mr-2, pl-[3px], pr-auto.
  /(?<![\w-])-?(?:ml|mr|pl|pr)-[\w./[\]%]+/g,
  // Positioned from a physical edge: left-0, -right-1/2, left-[3px].
  /(?<![\w-])-?(?:left|right)-(?:\d[\w./%]*|\[[^\]]+\]|full|auto|px)/g,
  // Alignment and transforms that name a side outright.
  /(?<![\w-])(?:text-left|text-right|float-left|float-right|origin-left|origin-right)(?![\w-])/g,
  // One-sided borders and corners. The lookahead keeps border-l out of
  // border-lavender, and rounded-l out of rounded-lg.
  /(?<![\w-])border-[lr](?![\w])/g,
  /(?<![\w-])rounded-(?:l|r|tl|tr|bl|br)(?![\w])/g,
  // Physical sibling spacing: these still compile to margin-left/-right.
  /(?<![\w-])(?:space|divide)-x-[\w./[\]%]+/g,
]

/** The CSS-property half, for stylesheets and inline style objects. */
const CSS_PATTERNS: readonly RegExp[] = [
  /(?<![\w-])(?:margin|padding|border)-(?:left|right)\s*:/g,
  /(?<![\w-])border-(?:top|bottom)-(?:left|right)-radius\s*:/g,
  /(?<![\w-])text-align\s*:\s*(?:left|right)\b/g,
  // A bare `left:`/`right:` inset, but only with a value that looks like a
  // length so a comment saying "left: the icon" is not a hit.
  /(?<![\w-])(?:left|right)\s*:\s*['"]?(?:0|[\d.]+(?:px|rem|em|%|vw|vh)|auto)['"]?/g,
  /(?<![\w-])(?:marginLeft|marginRight|paddingLeft|paddingRight|borderLeft|borderRight)\s*:/g,
  /textAlign\s*:\s*['"](?:left|right)['"]/g,
]

function extensionOf(file: string): string {
  const index = file.lastIndexOf('.')
  return index === -1 ? '' : file.slice(index)
}

/** Every audited file, relative to the repo root, forward slashes. */
export function auditedFiles(root = ROOT): string[] {
  const files: string[] = []

  const walk = (path: string) => {
    const full = join(root, path)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      for (const entry of readdirSync(full, { withFileTypes: true })) {
        if (entry.name === '__snapshots__' || entry.name === 'node_modules') continue
        walk(`${path}/${entry.name}`)
      }
      return
    }
    if (!EXTENSIONS.has(extensionOf(path))) return
    // A test may legitimately quote a physical class to prove something about
    // it (this guard's own fixtures do), so tests are not production markup.
    if (/\.test\.[jt]sx?$/.test(path)) return
    files.push(path.split(sep).join('/'))
  }

  for (const path of AUDITED) walk(path)
  return files.sort()
}

/** Physical-direction tokens in one source string, with their line numbers. */
export function physicalTokens(source: string, file = 'fixture.tsx'): Hit[] {
  const patterns = [...UTILITY_PATTERNS, ...CSS_PATTERNS]
  const hits: Hit[] = []

  source.split('\n').forEach((line, index) => {
    for (const pattern of patterns) {
      for (const match of line.matchAll(pattern)) {
        // A trailing colon is punctuation, not part of the name, and it would
        // make an allowlist key read `margin-left:`.
        hits.push({ file, line: index + 1, token: match[0].trim().replace(/:$/, '') })
      }
    }
  })

  return hits
}

/** Applies the allowlist, and drops duplicates from overlapping patterns. */
export function scan(
  files: readonly { file: string; source: string }[],
  exceptions: Exception[] = EXCEPTIONS,
): Hit[] {
  const allowed = new Set(exceptions.map((entry) => `${entry.file}\u0000${entry.token}`))
  const seen = new Set<string>()
  const hits: Hit[] = []

  for (const { file, source } of files) {
    for (const hit of physicalTokens(source, file)) {
      const key = `${hit.file}\u0000${hit.token}`
      if (allowed.has(key) || seen.has(`${key}\u0000${hit.line}`)) continue
      seen.add(`${key}\u0000${hit.line}`)
      hits.push(hit)
    }
  }

  return hits
}

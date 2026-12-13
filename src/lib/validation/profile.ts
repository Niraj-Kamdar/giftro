import { normalizeComm } from '../comms'
import { assign, FieldReader, isRecord, type FieldError, type Validated } from './field'
import { validateHandle } from './handle'
import { isHttpUrl, isMediaUrl } from './url'

export const PROFILE_KINDS = ['USER', 'ORG'] as const
export type ProfileKind = (typeof PROFILE_KINDS)[number]

/** Display-only link on the sheet. Never filtered on, so it stays JSON. */
export type Comm = {
  label: string
  handle: string
  icon?: string
  tone?: string
  /**
   * Chosen for the ID card, which has room for a few rather than all of them.
   * The sheet ignores it and shows the lot — this is about what gets printed.
   */
  pinned?: boolean
}

export const MAX_COMMS = 12

/* ── Identity extras (F-014, F-015) ─────────────────────────────────────── */

/**
 * Availability is a closed set rather than free text: it is the one identity
 * line that wants to become a filter ("who is hiring"), and a filter cannot
 * read a sentence. Null means "not saying", which is the default and never a
 * required field.
 */
export const AVAILABILITY_STATUSES = [
  'OPEN_TO_COLLAB',
  'OPEN_TO_WORK',
  'HIRING',
  'MENTORING',
] as const
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number]

export const MAX_PRONOUNS = 32
export const MAX_LOCATION = 64
export const MAX_TIMEZONE = 64

/**
 * An IANA zone name, checked by asking Intl to format with it -- the runtime
 * already carries the database, and a regex over "Area/City" would accept
 * plenty of names it does not know. Invalid input is a validation error, not a
 * silently dropped value, because a typo'd timezone is worth being told about.
 */
export function isValidTimezone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/* ── Free-form sections (F-007) ─────────────────────────────────────────── */

export const MAX_SECTIONS = 6
export const MAX_SECTION_LINKS = 6
export const MAX_SECTION_TITLE = 60
export const MAX_SECTION_BODY = 2_000
export const MAX_SECTION_LINK_LABEL = 32
export const MAX_SECTION_URL = 512
/** The whole column, not one field: D1 rows stay small and the sheet stays fast. */
export const MAX_SECTIONS_BYTES = 16_384

export type SectionLink = { label: string; url: string }

/**
 * One hand-written block on the sheet: a heading, optional prose, optional
 * links, optional image. Everything is display-only, so it rides in one JSON
 * column (the banner_config pattern) -- but unlike banner_config it IS strictly
 * validated here, because it is the only shape the sheet will trust enough to
 * render links from.
 */
export type ProfileSection = {
  title: string
  body: string | null
  links: SectionLink[]
  mediaUrl: string | null
}


/** What fits the printed card without the handles being cut to stumps. */
export const MAX_PINNED_COMMS = 6
const MAX_BANNER_CONFIG_BYTES = 8_192
/** Theme, accent, layout, type scale and avatar URL. Far smaller than a banner. */
const MAX_APPEARANCE_BYTES = 4_096

/* ── Skills (F-036) ────────────────────────────────────────────────────── */

/** More than a dozen reads as a keyword dump, and the sheet has one line. */
export const MAX_SKILLS = 12
export const MAX_SKILL_LENGTH = 24

/**
 * A curated starter taxonomy, grouped only to make the picker scannable. It is
 * a suggestion list, not a closed set: anything a person types is accepted and
 * stored as typed, because a taxonomy that refuses "ZK" or "Anchor" the week
 * before they matter is worse than none.
 */
export const SKILL_GROUPS = [
  {
    label: 'ENGINEERING',
    skills: [
      'TypeScript',
      'JavaScript',
      'React',
      'Node.js',
      'Python',
      'Rust',
      'Go',
      'Solidity',
      'SQL',
      'DevOps',
    ],
  },
  {
    label: 'SOLANA',
    skills: ['Solana', 'Anchor', 'Metaplex', 'Wallet Adapter', 'DeFi', 'NFTs', 'ZK'],
  },
  {
    label: 'PRODUCT & DESIGN',
    skills: ['Product', 'Design', 'UI/UX', 'Figma', 'Motion'],
  },
  {
    label: 'AI',
    skills: ['AI', 'LLMs', 'Agents', 'Prompting'],
  },
  {
    label: 'GROWTH & COMMUNITY',
    skills: ['DevRel', 'Community', 'Events', 'Content', 'Marketing', 'BD'],
  },
] as const

/** Flat form of the taxonomy, for lookups that do not care about grouping. */
export const SKILL_TAXONOMY: readonly string[] = SKILL_GROUPS.flatMap((group) => [
  ...group.skills,
])

/**
 * Canonical spelling of one skill: trimmed, inner whitespace collapsed, and
 * capped. Case is kept for display ("UI/UX", "Node.js"), while storage and
 * comparison are case-insensitive.
 *
 * Returns null for anything that would be an empty or purely punctuation tag.
 */
export function normalizeSkill(raw: string): string | null {
  const skill = raw.trim().replace(/\s+/g, ' ').slice(0, MAX_SKILL_LENGTH).trim()
  if (skill.length === 0) return null
  // A tag of only punctuation cannot be searched for and renders as noise.
  if (!/[\p{L}\p{N}]/u.test(skill)) return null
  return skill
}

/**
 * Dedupes case-insensitively, keeping the first spelling and the order given,
 * and stops at the cap. Invalid entries are dropped rather than rejecting the
 * whole list: a chip typed as "###" should not lose the other eleven.
 */
export function normalizeSkills(raw: readonly string[]): string[] {
  const seen = new Set<string>()
  const skills: string[] = []

  for (const entry of raw) {
    const skill = normalizeSkill(entry)
    if (!skill) continue
    const key = skill.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    skills.push(skill)
    if (skills.length >= MAX_SKILLS) break
  }

  return skills
}

/** URL segment for a skill landing page. `Node.js` and `nodejs` differ, so the
 *  page resolves a slug back through the stored spellings rather than parsing
 *  it. */
export function skillSlug(skill: string): string {
  return skill
    .toLowerCase()
    .normalize('NFKD')
    // Spoken forms, so C, C++ and C# do not all collapse to `c`.
    .replace(/\+\+/g, '-plus-plus')
    .replace(/\+/g, '-plus')
    .replace(/#/g, '-sharp')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Every writable field. Create requires a subset; PATCH takes any subset. */
export type ProfileFields = {
  handle: string
  kind: ProfileKind
  displayName: string
  title: string | null
  bio: string | null
  seed: number | null
  joinedOn: string
  comms: Comm[]
  bannerConfig: Record<string, unknown> | null
  bannerUrl: string | null
  ogUrl: string | null
  /** Opaque JSON; `lib/sheet/appearance.ts` owns the shape. */
  appearance: Record<string, unknown> | null
  /* F-014, F-015: optional identity lines. Null means "not saying". */
  pronouns: string | null
  location: string | null
  timezone: string | null
  availability: AvailabilityStatus | null
  /* F-007: display-only blocks, strictly validated by `readSections`. */
  sections: ProfileSection[] | null
  /**
   * Not a column: rows in `profile_skill`. Carried on the same patch so a form
   * saves identity and skills in one request, and split out by the API handler
   * before the profile UPDATE.
   */
  skills: string[]
}

export type ProfilePatch = Partial<ProfileFields>

/** `handle` and `kind` are immutable — a sheet's URL and its shape are not edits. */
export type ProfileCreate = ProfilePatch &
  Pick<ProfileFields, 'handle' | 'kind' | 'displayName' | 'joinedOn'>

function readComms(reader: FieldReader, body: unknown): Comm[] | undefined {
  if (!reader.has('comms')) return undefined

  const raw = (body as Record<string, unknown>).comms
  if (!Array.isArray(raw)) {
    reader.errors.push({ field: 'comms', reason: 'EXPECTED_ARRAY' })
    return undefined
  }
  if (raw.length > MAX_COMMS) {
    reader.errors.push({ field: 'comms', reason: 'TOO_MANY_ITEMS' })
    return undefined
  }

  const comms: Comm[] = []
  raw.forEach((entry, index) => {
    const item = new FieldReader(entry)
    const label = item.text('label', 24)
    const handle = item.text('handle', 120)
    const icon = item.text('icon', 32)
    const tone = item.text('tone', 24)
    const pinned = item.bool('pinned')

    for (const error of item.errors) {
      reader.errors.push({ field: `comms[${index}].${error.field}`, reason: error.reason })
    }
    if (label === undefined) reader.errors.push({ field: `comms[${index}].label`, reason: 'REQUIRED' })
    if (handle === undefined) reader.errors.push({ field: `comms[${index}].handle`, reason: 'REQUIRED' })
    if (label === undefined || handle === undefined) return

    // Canonical label and a platform-checked handle. A known network gets its
    // rule; an unknown one is the user's own and is only trimmed.
    const normalized = normalizeComm({ label, handle })
    if (!normalized.ok) {
      reader.errors.push({
        field: `comms[${index}].${normalized.problem.field}`,
        reason: normalized.problem.reason,
      })
      return
    }

    comms.push({
      ...normalized.value,
      ...(icon ? { icon } : {}),
      ...(tone ? { tone } : {}),
      ...(pinned ? { pinned } : {}),
    })
  })

  // Capped here as well as in the form, because the card lays the pinned ones
  // out on a fixed grid and the API is what actually decides what is stored.
  if (comms.filter((comm) => comm.pinned).length > MAX_PINNED_COMMS) {
    reader.errors.push({ field: 'comms', reason: 'TOO_MANY_PINNED' })
    return undefined
  }

  return comms
}

/**
 * Availability is nullable on purpose: `null` (or `''`) clears it, and a
 * missing key leaves it alone. `FieldReader.enum` cannot express a clear, so
 * this reads the raw value itself.
 */
function readAvailability(
  reader: FieldReader,
  body: unknown,
): AvailabilityStatus | null | undefined {
  if (!reader.has('availability')) return undefined

  const raw = (body as Record<string, unknown>).availability
  if (raw === null || raw === '') return null
  if (typeof raw !== 'string') {
    reader.errors.push({ field: 'availability', reason: 'EXPECTED_STRING' })
    return undefined
  }
  if (!(AVAILABILITY_STATUSES as readonly string[]).includes(raw)) {
    reader.errors.push({ field: 'availability', reason: 'NOT_ALLOWED' })
    return undefined
  }
  return raw as AvailabilityStatus
}

/**
 * A join date is a date that already happened. The ISO read stays in
 * `FieldReader.isoDate`, so a malformed date keeps its own reason and only a
 * well-formed one can reach the future check; `YYYY-MM-DD` compares correctly
 * as a string. UTC is the reference because that is the date the form seeds
 * and the one the column stores.
 */
function readJoinedOn(reader: FieldReader): string | undefined {
  const value = reader.isoDate('joinedOn')
  if (value === undefined) return undefined

  const today = new Date().toISOString().slice(0, 10)
  if (value > today) {
    reader.errors.push({ field: 'joinedOn', reason: 'FUTURE_DATE' })
    return undefined
  }
  return value
}

/** Timezone is text with a real-world constraint, so it validates after cleaning. */
function readTimezone(reader: FieldReader): string | null | undefined {
  const value = reader.nullableText('timezone', MAX_TIMEZONE)
  if (value === undefined || value === null) return value
  if (!isValidTimezone(value)) {
    reader.errors.push({ field: 'timezone', reason: 'INVALID_TIMEZONE' })
    return undefined
  }
  return value
}

/** One `links[]` entry: a short label and a web URL. */
function readSectionLinks(item: FieldReader, entry: Record<string, unknown>): SectionLink[] {
  if (!item.has('links')) return []

  const raw = entry.links
  if (!Array.isArray(raw)) {
    item.errors.push({ field: 'links', reason: 'EXPECTED_ARRAY' })
    return []
  }
  if (raw.length > MAX_SECTION_LINKS) {
    item.errors.push({ field: 'links', reason: 'TOO_MANY_ITEMS' })
    return []
  }

  const links: SectionLink[] = []
  raw.forEach((value, index) => {
    const link = new FieldReader(value)
    const label = link.text('label', MAX_SECTION_LINK_LABEL)
    const url = link.text('url', MAX_SECTION_URL)

    for (const error of link.errors) {
      item.errors.push({ field: `links[${index}].${error.field}`, reason: error.reason })
    }
    if (label === undefined) {
      item.errors.push({ field: `links[${index}].label`, reason: 'REQUIRED' })
    }
    if (url === undefined) {
      item.errors.push({ field: `links[${index}].url`, reason: 'REQUIRED' })
    } else if (!isHttpUrl(url)) {
      item.errors.push({ field: `links[${index}].url`, reason: 'UNSUPPORTED_SCHEME' })
    }
    if (label !== undefined && url !== undefined && isHttpUrl(url)) links.push({ label, url })
  })

  return links
}

/**
 * The sections column. A JSON array rather than an object, so it is read by
 * hand instead of through `jsonObject` -- and validated field by field, because
 * unlike the banner this one puts user-written URLs on the page.
 *
 * `null` clears the column. An entry without a title is dropped with an error,
 * rather than rejecting the whole list: one malformed block should not cost
 * the other five.
 */
function readSections(
  reader: FieldReader,
  body: unknown,
): ProfileSection[] | null | undefined {
  if (!reader.has('sections')) return undefined
  if ((body as Record<string, unknown>).sections === null) return null

  const raw = (body as Record<string, unknown>).sections
  if (!Array.isArray(raw)) {
    reader.errors.push({ field: 'sections', reason: 'EXPECTED_ARRAY' })
    return undefined
  }
  if (raw.length > MAX_SECTIONS) {
    reader.errors.push({ field: 'sections', reason: 'TOO_MANY_ITEMS' })
    return undefined
  }

  const sections: ProfileSection[] = []
  raw.forEach((value, index) => {
    const item = new FieldReader(value)
    const entry = isRecord(value) ? value : {}
    const title = item.text('title', MAX_SECTION_TITLE)
    const sectionBody = item.nullableText('body', MAX_SECTION_BODY)
    const mediaUrl = item.nullableText('mediaUrl', MAX_SECTION_URL)
    if (mediaUrl !== undefined && mediaUrl !== null && !isMediaUrl(mediaUrl)) {
      item.errors.push({ field: 'mediaUrl', reason: 'UNSUPPORTED_SCHEME' })
    }
    const links = readSectionLinks(item, entry)

    for (const error of item.errors) {
      reader.errors.push({ field: `sections[${index}].${error.field}`, reason: error.reason })
    }
    if (title === undefined) {
      reader.errors.push({ field: `sections[${index}].title`, reason: 'REQUIRED' })
      return
    }

    sections.push({
      title,
      body: sectionBody ?? null,
      links,
      mediaUrl: mediaUrl ?? null,
    })
  })

  // Checked after cleaning and normalising, on the exact bytes that would be
  // stored -- a cap on the input would let whitespace padding through.
  if (JSON.stringify(sections).length > MAX_SECTIONS_BYTES) {
    reader.errors.push({ field: 'sections', reason: 'TOO_LARGE' })
    return undefined
  }

  return sections
}

/** Reads any subset of the writable fields. `handle` and `kind` are ignored. */
export function parseProfilePatch(body: unknown): Validated<ProfilePatch> {
  const reader = new FieldReader(body)
  const patch: ProfilePatch = {}

  assign(patch, 'displayName', reader.text('displayName', 80))
  assign(patch, 'title', reader.nullableText('title', 48))
  assign(patch, 'bio', reader.nullableText('bio', 280))
  assign(patch, 'seed', reader.nullableInt('seed', 0, 2_147_483_647))
  assign(patch, 'joinedOn', readJoinedOn(reader))
  assign(patch, 'comms', readComms(reader, body))
  assign(patch, 'bannerConfig', reader.jsonObject('bannerConfig', MAX_BANNER_CONFIG_BYTES))
  assign(patch, 'bannerUrl', reader.nullableText('bannerUrl', 512))
  assign(patch, 'ogUrl', reader.nullableText('ogUrl', 512))
  assign(patch, 'appearance', reader.jsonObject('appearance', MAX_APPEARANCE_BYTES))
  assign(patch, 'pronouns', reader.nullableText('pronouns', MAX_PRONOUNS))
  assign(patch, 'location', reader.nullableText('location', MAX_LOCATION))
  assign(patch, 'timezone', readTimezone(reader))
  assign(patch, 'availability', readAvailability(reader, body))
  assign(patch, 'sections', readSections(reader, body))

  // Read twice the cap so a list padded with duplicates or blanks still yields
  // a full set after normalisation, while the raw list stays bounded.
  const rawSkills = reader.stringArray('skills', MAX_SKILLS * 2, MAX_SKILL_LENGTH * 2)
  if (rawSkills !== undefined) patch.skills = normalizeSkills(rawSkills)

  if (!reader.ok) return { ok: false, errors: reader.errors }
  return { ok: true, value: patch }
}

export function parseProfileCreate(body: unknown): Validated<ProfileCreate> {
  const patched = parseProfilePatch(body)
  const reader = new FieldReader(body)
  const errors: FieldError[] = patched.ok ? [] : [...patched.errors]

  const rawHandle = reader.text('handle', 64)
  let handle: string | undefined
  if (rawHandle === undefined) {
    errors.push({ field: 'handle', reason: reader.has('handle') ? 'INVALID' : 'REQUIRED' })
  } else {
    const result = validateHandle(rawHandle)
    if (result.ok) handle = result.handle
    else errors.push({ field: 'handle', reason: result.reason })
  }

  const kind = reader.enum('kind', PROFILE_KINDS)
  if (kind === undefined) {
    errors.push({ field: 'kind', reason: reader.has('kind') ? 'NOT_ALLOWED' : 'REQUIRED' })
  }

  // A field that was supplied but rejected already has a specific error; only
  // a genuinely absent field earns REQUIRED on top of it.
  const patch = patched.ok ? patched.value : {}
  for (const field of ['displayName', 'joinedOn'] as const) {
    if (patch[field] === undefined && !reader.has(field)) {
      errors.push({ field, reason: 'REQUIRED' })
    }
  }

  if (errors.length > 0 || handle === undefined || kind === undefined) {
    return { ok: false, errors }
  }

  return {
    ok: true,
    value: {
      ...patch,
      handle,
      kind,
      displayName: patch.displayName as string,
      joinedOn: patch.joinedOn as string,
    },
  }
}

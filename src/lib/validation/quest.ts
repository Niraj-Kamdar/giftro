import { assign, FieldReader, isRecord, type FieldError, type Validated } from './field'
import { normalizeSkills } from './profile'
import { isHttpUrl, isMediaUrl } from './url'

export const QUEST_TYPES = ['PROJECT', 'CONTENT'] as const
/**
 * There used to be a third, LIVE, which nothing distinguished from SHIPPED —
 * see migration 0002. A quest is either finished or it isn't.
 */
export const QUEST_STATUSES = ['IN_PROGRESS', 'SHIPPED'] as const

/** F-011: publication, which is a different question from `pinned`. */
export const QUEST_VISIBILITIES = ['PUBLIC', 'UNLISTED'] as const

export type QuestType = (typeof QUEST_TYPES)[number]
/** Underscored, matching the column CHECK. `IN PROGRESS` is a rendering choice. */
export type QuestStatus = (typeof QUEST_STATUSES)[number]
export type QuestVisibility = (typeof QUEST_VISIBILITIES)[number]

export const MAX_STACK_ITEMS = 8
/** Tags share the skill taxonomy and its normalisation, with a smaller cap. */
export const MAX_QUEST_TAGS = 8

/* ── Depth fields (F-008, F-018) ────────────────────────────────────────── */

/**
 * The long body is markdown-ish prose, rendered through the safe subset in
 * `lib/sheet/markdown.ts`. 4k is a couple of screens -- enough for a real
 * write-up, small enough that the column stays cheap to ship to every visitor.
 */
export const MAX_QUEST_DETAILS = 4_000

export const MAX_MEDIA_URL = 512
/** The whole media object, not one URL: three fields plus their names. */
export const MAX_MEDIA_BYTES = 2_048

/**
 * F-008: the attachments a quest can carry. Every field is optional and every
 * one is a URL the sheet re-checks before rendering -- `imageUrl` may also be
 * one of our own `/media/...` uploads, the other two are links out.
 */
export type QuestMedia = {
  imageUrl: string | null
  linkUrl: string | null
  repo: string | null
}


export type QuestFields = {
  type: QuestType
  status: QuestStatus
  title: string
  blurb: string | null
  stack: string[]
  tags: string[]
  link: string | null
  datedOn: string | null
  pinned: boolean
  sort: number
  /* F-009: excluded from public surfaces while `draft`, or before `publishAt`. */
  visibility: QuestVisibility
  draft: boolean
  publishAt: string | null
  /* F-008 and F-018. */
  media: QuestMedia | null
  details: string | null
}

export type QuestPatch = Partial<QuestFields>

export type QuestCreate = QuestPatch & Pick<QuestFields, 'type' | 'status' | 'title'>

/**
 * `link` is stored as the user typed it — the mockup shows bare
 * `github.com/...`, so requiring a scheme would be wrong. That means the column
 * is not a URL, and anything rendering it into an `href` must add the scheme
 * itself. What we do reject here is an explicit non-web scheme, because
 * `javascript:` reaching an `href` is the one failure that is not cosmetic.
 */
function readLink(reader: FieldReader): string | null | undefined {
  const value = reader.nullableText('link', 512)
  if (value === undefined || value === null) return value

  if (/\s/.test(value)) {
    reader.errors.push({ field: 'link', reason: 'CONTAINS_WHITESPACE' })
    return undefined
  }

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)
  if (scheme && !['http', 'https'].includes(scheme[1].toLowerCase())) {
    reader.errors.push({ field: 'link', reason: 'UNSUPPORTED_SCHEME' })
    return undefined
  }

  return value
}

/**
 * A publish timestamp. Stored as UTC ISO so string comparison in SQL is also
 * chronological comparison -- `publish_at <= now` only means what it looks
 * like if every row is the same shape. `null` clears it; a date without a time
 * is accepted by Date.parse and normalised to midnight UTC.
 */
function readPublishAt(reader: FieldReader, body: unknown): string | null | undefined {
  if (!reader.has('publishAt')) return undefined

  const raw = (body as Record<string, unknown>).publishAt
  if (raw === null || raw === '') return null
  if (typeof raw !== 'string') {
    reader.errors.push({ field: 'publishAt', reason: 'EXPECTED_STRING' })
    return undefined
  }

  const value = raw.trim()
  if (value.length > 40) {
    reader.errors.push({ field: 'publishAt', reason: 'TOO_LONG' })
    return undefined
  }
  const time = Date.parse(value)
  if (Number.isNaN(time)) {
    reader.errors.push({ field: 'publishAt', reason: 'EXPECTED_TIMESTAMP' })
    return undefined
  }
  return new Date(time).toISOString()
}

/** One media URL: required-shape text, then the scheme allowlist. */
function readMediaUrl(
  item: FieldReader,
  field: keyof QuestMedia,
  allowMediaPath: boolean,
): string | null | undefined {
  const value = item.nullableText(field, MAX_MEDIA_URL)
  if (value === undefined || value === null) return value

  const safe = allowMediaPath ? isMediaUrl(value) : isHttpUrl(value)
  if (!safe) {
    item.errors.push({ field, reason: 'UNSUPPORTED_SCHEME' })
    return undefined
  }
  return value
}

/**
 * F-008: an image, a link preview and a repository, all optional.
 *
 * The image may be one of our own uploads (`/media/...`) as well as an http
 * URL; the link and the repo are links out, so they must be absolute web URLs.
 * An object with all three empty is stored as NULL rather than as `{}` -- the
 * same "nothing set is nothing" rule appearance follows.
 */
function readMedia(reader: FieldReader, body: unknown): QuestMedia | null | undefined {
  if (!reader.has('media')) return undefined
  if ((body as Record<string, unknown>).media === null) return null

  const raw = (body as Record<string, unknown>).media
  if (!isRecord(raw)) {
    reader.errors.push({ field: 'media', reason: 'EXPECTED_OBJECT' })
    return undefined
  }
  if (JSON.stringify(raw).length > MAX_MEDIA_BYTES) {
    reader.errors.push({ field: 'media', reason: 'TOO_LARGE' })
    return undefined
  }

  const item = new FieldReader(raw)
  const imageUrl = readMediaUrl(item, 'imageUrl', true)
  const linkUrl = readMediaUrl(item, 'linkUrl', false)
  const repo = readMediaUrl(item, 'repo', false)

  for (const error of item.errors) {
    reader.errors.push({ field: `media.${error.field}`, reason: error.reason })
  }
  if (!item.ok) return undefined

  if (imageUrl == null && linkUrl == null && repo == null) return null
  return { imageUrl: imageUrl ?? null, linkUrl: linkUrl ?? null, repo: repo ?? null }
}

export function parseQuestPatch(body: unknown): Validated<QuestPatch> {
  const reader = new FieldReader(body)
  const patch: QuestPatch = {}

  assign(patch, 'type', reader.enum('type', QUEST_TYPES))
  assign(patch, 'status', reader.enum('status', QUEST_STATUSES))
  assign(patch, 'title', reader.text('title', 80))
  assign(patch, 'blurb', reader.nullableText('blurb', 200))
  assign(patch, 'stack', reader.stringArray('stack', MAX_STACK_ITEMS, 24))

  const rawTags = reader.stringArray('tags', MAX_QUEST_TAGS * 2, 48)
  if (rawTags !== undefined) patch.tags = normalizeSkills(rawTags).slice(0, MAX_QUEST_TAGS)

  assign(patch, 'link', readLink(reader))
  assign(patch, 'datedOn', reader.nullableIsoDate('datedOn'))
  assign(patch, 'pinned', reader.bool('pinned'))
  assign(patch, 'sort', reader.int('sort', 0, 2_147_483_647))
  assign(patch, 'visibility', reader.enum('visibility', QUEST_VISIBILITIES))
  assign(patch, 'draft', reader.bool('draft'))
  assign(patch, 'publishAt', readPublishAt(reader, body))
  assign(patch, 'media', readMedia(reader, body))
  assign(patch, 'details', reader.nullableText('details', MAX_QUEST_DETAILS))

  if (!reader.ok) return { ok: false, errors: reader.errors }
  return { ok: true, value: patch }
}

export function parseQuestCreate(body: unknown): Validated<QuestCreate> {
  const patched = parseQuestPatch(body)
  const errors: FieldError[] = patched.ok ? [] : [...patched.errors]

  // A field that was supplied but rejected already has a specific error; only
  // a genuinely absent field earns REQUIRED on top of it.
  const supplied = new FieldReader(body)
  const patch = patched.ok ? patched.value : {}
  for (const field of ['type', 'status', 'title'] as const) {
    if (patch[field] === undefined && !supplied.has(field)) {
      errors.push({ field, reason: 'REQUIRED' })
    }
  }

  if (errors.length > 0) return { ok: false, errors }

  return {
    ok: true,
    value: {
      ...patch,
      type: patch.type as QuestType,
      status: patch.status as QuestStatus,
      title: patch.title as string,
    },
  }
}

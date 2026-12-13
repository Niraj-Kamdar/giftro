import { assign, FieldReader, type FieldError, type Validated } from './field'
import { normalizeSkills } from './profile'

export const QUEST_TYPES = ['PROJECT', 'CONTENT'] as const
/**
 * There used to be a third, LIVE, which nothing distinguished from SHIPPED —
 * see migration 0002. A quest is either finished or it isn't.
 */
export const QUEST_STATUSES = ['IN_PROGRESS', 'SHIPPED'] as const

export type QuestType = (typeof QUEST_TYPES)[number]
/** Underscored, matching the column CHECK. `IN PROGRESS` is a rendering choice. */
export type QuestStatus = (typeof QUEST_STATUSES)[number]

export const MAX_STACK_ITEMS = 8
/** Tags share the skill taxonomy and its normalisation, with a smaller cap. */
export const MAX_QUEST_TAGS = 8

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

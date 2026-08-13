import { assign, FieldReader, type FieldError, type Validated } from './field'
import { validateHandle } from './handle'

export const PROFILE_KINDS = ['USER', 'ORG'] as const
export type ProfileKind = (typeof PROFILE_KINDS)[number]

/** Display-only link on the sheet. Never filtered on, so it stays JSON. */
export type Comm = {
  label: string
  handle: string
  icon?: string
  tone?: string
}

export const MAX_COMMS = 12
const MAX_BANNER_CONFIG_BYTES = 8_192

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

    for (const error of item.errors) {
      reader.errors.push({ field: `comms[${index}].${error.field}`, reason: error.reason })
    }
    if (label === undefined) reader.errors.push({ field: `comms[${index}].label`, reason: 'REQUIRED' })
    if (handle === undefined) reader.errors.push({ field: `comms[${index}].handle`, reason: 'REQUIRED' })
    if (label === undefined || handle === undefined) return

    comms.push({ label, handle, ...(icon ? { icon } : {}), ...(tone ? { tone } : {}) })
  })

  return comms
}

/** Reads any subset of the writable fields. `handle` and `kind` are ignored. */
export function parseProfilePatch(body: unknown): Validated<ProfilePatch> {
  const reader = new FieldReader(body)
  const patch: ProfilePatch = {}

  assign(patch, 'displayName', reader.text('displayName', 80))
  assign(patch, 'title', reader.nullableText('title', 48))
  assign(patch, 'bio', reader.nullableText('bio', 280))
  assign(patch, 'seed', reader.nullableInt('seed', 0, 2_147_483_647))
  assign(patch, 'joinedOn', reader.isoDate('joinedOn'))
  assign(patch, 'comms', readComms(reader, body))
  assign(patch, 'bannerConfig', reader.jsonObject('bannerConfig', MAX_BANNER_CONFIG_BYTES))
  assign(patch, 'bannerUrl', reader.nullableText('bannerUrl', 512))
  assign(patch, 'ogUrl', reader.nullableText('ogUrl', 512))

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

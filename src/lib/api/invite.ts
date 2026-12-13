/**
 * F-034: the invite API.
 *
 * Public half: `GET /api/invites/status`, which onboarding reads to decide
 * whether a code is required. Admin half: issuing waves and codes, under
 * `/api/admin/invites`, gated by Cloudflare Access in `src/middleware.ts` --
 * these handlers authenticate nothing themselves, and `actor` is the verified
 * Access identity the middleware hands in.
 *
 * The plaintext code exists in exactly one response, ever. Everything after
 * that reads the hash.
 */

import {
  findInviteWaveById,
  insertInviteCode,
  insertInviteWave,
  inviteRequired,
  listInviteWaves,
  revokeInviteCode,
} from '../db/invite'
import { generateInviteCode, hashInviteCode } from '../invite/code'
import { isRecord } from '../validation/field'
import { apiError, invalidBody, json, notFound, readJsonBody } from './http'

const MAX_WAVE_NAME = 60
const MAX_CODE_LABEL = 60
const MAX_CODE_USES = 1000

/** `GET /api/invites/status` -- `{ required }`, nothing else. */
export async function handleInviteStatus(db: D1Database): Promise<Response> {
  return json({ required: await inviteRequired(db) })
}

/* ── Admin ────────────────────────────────────────────────────────────── */

export async function handleListInvites(db: D1Database): Promise<Response> {
  return json({ waves: await listInviteWaves(db) })
}

export async function handleCreateInviteWave(
  db: D1Database,
  request: Request,
  actor: string | null,
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  if (!isRecord(body.body)) return invalidBody([{ field: 'body', reason: 'EXPECTED_OBJECT' }])

  const { name, gated } = body.body
  const fields: { field: string; reason: string }[] = []

  const trimmed = typeof name === 'string' ? name.trim() : ''
  if (!trimmed) fields.push({ field: 'name', reason: 'REQUIRED' })
  else if (trimmed.length > MAX_WAVE_NAME) fields.push({ field: 'name', reason: 'TOO_LONG' })

  if (gated !== undefined && typeof gated !== 'boolean') {
    fields.push({ field: 'gated', reason: 'EXPECTED_BOOLEAN' })
  }
  if (fields.length > 0) return invalidBody(fields)

  const wave = await insertInviteWave(db, { name: trimmed, gated: gated === true }, actor)
  return json(wave, 201)
}

export async function handleCreateInviteCode(
  db: D1Database,
  request: Request,
  actor: string | null,
  now = new Date(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  if (!isRecord(body.body)) return invalidBody([{ field: 'body', reason: 'EXPECTED_OBJECT' }])

  const { waveId, label, maxUses, expiresAt } = body.body
  const fields: { field: string; reason: string }[] = []

  if (typeof waveId !== 'string' || !waveId) fields.push({ field: 'waveId', reason: 'REQUIRED' })
  if (label !== undefined && label !== null && typeof label !== 'string') {
    fields.push({ field: 'label', reason: 'EXPECTED_STRING' })
  } else if (typeof label === 'string' && label.length > MAX_CODE_LABEL) {
    fields.push({ field: 'label', reason: 'TOO_LONG' })
  }
  if (
    maxUses !== undefined &&
    (!Number.isInteger(maxUses) || (maxUses as number) < 1 || (maxUses as number) > MAX_CODE_USES)
  ) {
    fields.push({ field: 'maxUses', reason: 'OUT_OF_RANGE' })
  }
  if (expiresAt !== undefined && expiresAt !== null) {
    if (typeof expiresAt !== 'string' || Number.isNaN(Date.parse(expiresAt))) {
      fields.push({ field: 'expiresAt', reason: 'INVALID_DATE' })
    } else if (Date.parse(expiresAt) <= now.getTime()) {
      fields.push({ field: 'expiresAt', reason: 'OUT_OF_RANGE' })
    }
  }
  if (fields.length > 0) return invalidBody(fields)

  const wave = await findInviteWaveById(db, waveId as string)
  if (!wave) return notFound('wave')

  // Shown once, hashed for storage: the response is the only copy.
  const code = generateInviteCode()
  const invite = await insertInviteCode(
    db,
    {
      waveId: wave.id,
      codeHash: await hashInviteCode(code),
      label: typeof label === 'string' && label.trim() ? label.trim() : null,
      maxUses: (maxUses as number | undefined) ?? 1,
      expiresAt: typeof expiresAt === 'string' ? new Date(expiresAt).toISOString() : null,
    },
    actor,
    now.toISOString(),
  )

  return json({ code, invite }, 201)
}

export async function handleRevokeInviteCode(db: D1Database, id: string): Promise<Response> {
  const revoked = await revokeInviteCode(db, id)
  if (!revoked) {
    return apiError(409, 'ALREADY_DECIDED', 'That code was already revoked, or does not exist.')
  }

  return json({ ok: true })
}

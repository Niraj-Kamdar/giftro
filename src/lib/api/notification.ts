/**
 * The inbox API.
 *
 * Every endpoint resolves the profile from the SESSION WALLET, never from the
 * URL or body -- there is nothing to authorise beyond "your own inbox", and an
 * id taken from the caller would invite a check that could be forgotten. The
 * one id that does come from the URL, the notification id, is always paired
 * with that profile id in the WHERE clause, so a stranger's id is a 404 and
 * never a hint that it exists.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileByOwnerId, type Profile } from '../db/profile'
import {
  countNotifications,
  findNotificationPreference,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  upsertNotificationPreference,
  type NotificationPreference,
} from '../notification/store'
import { isRecord } from '../validation/field'
import { apiError, invalidBody, json, noContent, notFound, readJsonBody } from './http'

const DEFAULT_LIMIT = 20
const MAX_LIMIT = 50

type Mine = { ok: true; profile: Profile } | { ok: false; response: Response }

/** One wallet, one profile -- the same resolution `/settings` and the email API use. */
async function requireProfile(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Mine> {
  const auth = await resolveAuthenticatedWallet(request, config)
  if (!auth.ok) return auth

  const profile = await findProfileByOwnerId(db, auth.wallet.walletAddress)
  if (!profile) {
    return {
      ok: false,
      response: apiError(404, 'NOT_FOUND', 'This wallet does not own a giftro.'),
    }
  }

  return { ok: true, profile }
}

type Pagination =
  | { ok: true; limit: number; offset: number }
  | { ok: false; fields: { field: string; reason: string }[] }

/**
 * `?limit=&offset=`, both optional. Rejected rather than clamped: a client
 * asking for 500 is a bug, and silently giving it 50 makes that bug quiet.
 */
function readPagination(url: URL): Pagination {
  const rawLimit = url.searchParams.get('limit')
  const rawOffset = url.searchParams.get('offset')

  const limit = rawLimit === null ? DEFAULT_LIMIT : Number(rawLimit)
  const offset = rawOffset === null ? 0 : Number(rawOffset)

  const fields: { field: string; reason: string }[] = []
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_LIMIT) {
    fields.push({ field: 'limit', reason: 'OUT_OF_RANGE' })
  }
  if (!Number.isInteger(offset) || offset < 0) {
    fields.push({ field: 'offset', reason: 'OUT_OF_RANGE' })
  }

  return fields.length > 0 ? { ok: false, fields } : { ok: true, limit, offset }
}

/* ── Inbox ─────────────────────────────────────────────────────────────── */

/** `GET /api/notifications?limit=&offset=` */
export async function handleListNotifications(
  db: D1Database,
  request: Request,
  config: SessionConfig,
  url: URL,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  const pagination = readPagination(url)
  if (!pagination.ok) return invalidBody(pagination.fields)

  // Independent reads, so they go together; a page can never be returned with
  // a count from a different moment than the page itself -- both statements
  // see the same database state within this request.
  const [notifications, counts] = await Promise.all([
    listNotifications(db, mine.profile.id, pagination),
    countNotifications(db, mine.profile.id),
  ])

  return json({
    notifications,
    unread: counts.unread,
    total: counts.total,
    limit: pagination.limit,
    offset: pagination.offset,
    hasMore: pagination.offset + notifications.length < counts.total,
  })
}

/** `POST /api/notifications/:id/read` -- idempotent, so a retry is a 204 too. */
export async function handleMarkNotificationRead(
  db: D1Database,
  id: string,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  const result = await markNotificationRead(db, id, mine.profile.id)
  if (result === 'NOT_FOUND') return notFound('notification')

  return noContent()
}

/** `POST /api/notifications/read-all` -- returns the count actually moved. */
export async function handleMarkAllNotificationsRead(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  return json({ marked: await markAllNotificationsRead(db, mine.profile.id) })
}

/* ── Preferences ──────────────────────────────────────────────────────── */

/** `GET /api/notifications/preferences` */
export async function handleGetNotificationPreference(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  return json(await findNotificationPreference(db, mine.profile.id))
}

/** `PATCH /api/notifications/preferences` with `{ inApp?, email? }`. */
export async function handleUpdateNotificationPreference(
  db: D1Database,
  request: Request,
  config: SessionConfig,
): Promise<Response> {
  const mine = await requireProfile(db, request, config)
  if (!mine.ok) return mine.response

  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  if (!isRecord(body.body)) return invalidBody([{ field: 'body', reason: 'EXPECTED_OBJECT' }])

  const patch: Partial<NotificationPreference> = {}
  const fields: { field: string; reason: string }[] = []

  for (const key of ['inApp', 'email'] as const) {
    if (!(key in body.body)) continue
    const value = body.body[key]
    if (typeof value !== 'boolean') fields.push({ field: key, reason: 'EXPECTED_BOOLEAN' })
    else patch[key] = value
  }

  if (fields.length > 0) return invalidBody(fields)

  return json(await upsertNotificationPreference(db, mine.profile.id, patch))
}

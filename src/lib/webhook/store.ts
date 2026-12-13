/**
 * Webhook storage: subscriptions plus the delivery outbox.
 *
 * The outbox is the point. A webhook is an HTTP request to somebody else's
 * server, and doing it inline would make an issuance fail or hang because a
 * subscriber was slow. Instead an event is written to `webhook_delivery` in the
 * same request as the thing that happened, and delivered afterwards --
 * `waitUntil` in production, inline in tests (see `deliver.ts`).
 *
 * The payload is stored, not rebuilt at delivery time: the signature covers
 * the bytes the receiver gets, so those bytes have to be the same ones.
 */

import type { Profile } from '../db/profile'

export const WEBHOOK_EVENTS = ['badge.issued', 'profile.updated'] as const
export type WebhookEvent = (typeof WEBHOOK_EVENTS)[number]

export function isWebhookEvent(value: string): value is WebhookEvent {
  return (WEBHOOK_EVENTS as readonly string[]).includes(value)
}

/** Cheap bound on a row flood from one profile; the API answers 422 past it. */
export const WEBHOOK_MAX_PER_PROFILE = 10

/** After this many attempts a delivery is FAILED and kept for inspection. */
export const WEBHOOK_MAX_ATTEMPTS = 5

export type WebhookRecord = {
  id: string
  profileId: string
  url: string
  /** Signing key. Only ever in memory on the server; never in a view. */
  secret: string
  events: WebhookEvent[]
  active: boolean
  createdAt: string
}

/** What the owner is shown. No secret: it was returned once, at creation. */
export type WebhookView = Omit<WebhookRecord, 'secret'>

/** Explicit, so a column added later is not published by a spread by accident. */
export function toWebhookView(record: WebhookRecord): WebhookView {
  return {
    id: record.id,
    profileId: record.profileId,
    url: record.url,
    events: record.events,
    active: record.active,
    createdAt: record.createdAt,
  }
}

type WebhookRow = {
  id: string
  profile_id: string
  url: string
  secret: string
  events: string
  active: number
  created_at: string
}

function decodeEvents(raw: string): WebhookEvent[] {
  try {
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return []
    return parsed.filter((value): value is WebhookEvent => typeof value === 'string' && isWebhookEvent(value))
  } catch {
    return []
  }
}

function toWebhook(row: WebhookRow): WebhookRecord {
  return {
    id: row.id,
    profileId: row.profile_id,
    url: row.url,
    secret: row.secret,
    events: decodeEvents(row.events),
    active: row.active === 1,
    createdAt: row.created_at,
  }
}

export function generateWebhookSecret(): string {
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  return `whsec_${Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')}`
}

export async function createWebhook(
  db: D1Database,
  input: {
    profileId: string
    url: string
    secret: string
    events: readonly WebhookEvent[]
    now?: string
  },
): Promise<WebhookRecord> {
  const row = await db
    .prepare(
      `INSERT INTO webhook (id, profile_id, url, secret, events, created_at)
       VALUES (?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      input.profileId,
      input.url,
      input.secret,
      JSON.stringify(input.events),
      input.now ?? new Date().toISOString(),
    )
    .first<WebhookRow>()

  return toWebhook(row!)
}

export async function listWebhooksByProfile(
  db: D1Database,
  profileId: string,
): Promise<WebhookRecord[]> {
  const { results } = await db
    .prepare('SELECT * FROM webhook WHERE profile_id = ? ORDER BY created_at DESC')
    .bind(profileId)
    .all<WebhookRow>()
  return results.map(toWebhook)
}

export async function countWebhooksByProfile(db: D1Database, profileId: string): Promise<number> {
  const row = await db
    .prepare('SELECT COUNT(*) AS total FROM webhook WHERE profile_id = ?')
    .bind(profileId)
    .first<{ total: number }>()
  return row?.total ?? 0
}

/** Scoped by profile so an id alone cannot delete somebody else's subscription. */
export async function deleteWebhook(
  db: D1Database,
  id: string,
  profileId: string,
): Promise<boolean> {
  const result = await db
    .prepare('DELETE FROM webhook WHERE id = ? AND profile_id = ?')
    .bind(id, profileId)
    .run()
  return (result.meta.changes ?? 0) > 0
}

/* ── The outbox ───────────────────────────────────────────────────────── */

export type PendingDelivery = {
  id: number
  webhookId: string
  event: string
  payload: string
  attempts: number
  createdAt: string
  url: string
  secret: string
  active: boolean
}

export type WebhookDelivery = {
  id: number
  webhookId: string
  event: string
  payload: string
  status: 'PENDING' | 'DELIVERED' | 'FAILED'
  attempts: number
  lastError: string | null
  createdAt: string
  deliveredAt: string | null
}

/**
 * Fans one event out to every active subscription on `subjectProfileId` that
 * asked for it. Returns how many deliveries were queued -- 0 when nobody is
 * listening, which is the common case and costs one indexed read.
 *
 * `data` must already be the public projection of whatever changed: this is
 * what leaves the building.
 */
export async function enqueueWebhookEvent(
  db: D1Database,
  event: WebhookEvent,
  subjectProfileId: string,
  data: unknown,
  now = new Date(),
): Promise<number> {
  const webhooks = (await listWebhooksByProfile(db, subjectProfileId)).filter(
    (webhook) => webhook.active && webhook.events.includes(event),
  )
  if (webhooks.length === 0) return 0

  const createdAt = now.toISOString()
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    type: event,
    createdAt,
    data,
  })

  await db.batch(
    webhooks.map((webhook) =>
      db
        .prepare(
          `INSERT INTO webhook_delivery (webhook_id, event, payload, created_at)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(webhook.id, event, payload, createdAt),
    ),
  )

  return webhooks.length
}

/** Convenience for the two events the product emits today. */
export async function enqueueProfileUpdated(
  db: D1Database,
  profile: Profile,
  now = new Date(),
): Promise<number> {
  return enqueueWebhookEvent(db, 'profile.updated', profile.id, { profile }, now)
}

export async function enqueueBadgeIssued(
  db: D1Database,
  input: {
    issuer: Profile
    badge: {
      id: string
      templateId: string
      recipientProfileId: string | null
      recipientWallet: string | null
      status: string
      issuedAt: string
    }
    template: { id: string; kind: string; name: string }
  },
  now = new Date(),
): Promise<number> {
  // An explicit projection, not the Badge object: that one carries the claim
  // code, which is the recipient's and must never be pushed to a subscriber.
  return enqueueWebhookEvent(
    db,
    'badge.issued',
    input.issuer.id,
    {
      issuer: { handle: input.issuer.handle, displayName: input.issuer.displayName },
      template: input.template,
      badge: {
        id: input.badge.id,
        templateId: input.badge.templateId,
        recipientProfileId: input.badge.recipientProfileId,
        recipientWallet: input.badge.recipientWallet,
        status: input.badge.status,
        issuedAt: input.badge.issuedAt,
      },
    },
    now,
  )
}

export async function listPendingDeliveries(
  db: D1Database,
  maxAttempts: number,
  limit: number,
): Promise<PendingDelivery[]> {
  const { results } = await db
    .prepare(
      `SELECT d.id, d.webhook_id, d.event, d.payload, d.attempts, d.created_at,
              w.url, w.secret, w.active
         FROM webhook_delivery d
         JOIN webhook w ON w.id = d.webhook_id
        WHERE d.status = 'PENDING' AND d.attempts < ?
        ORDER BY d.created_at, d.id
        LIMIT ?`,
    )
    .bind(maxAttempts, limit)
    .all<{
      id: number
      webhook_id: string
      event: string
      payload: string
      attempts: number
      created_at: string
      url: string
      secret: string
      active: number
    }>()

  return results.map((row) => ({
    id: row.id,
    webhookId: row.webhook_id,
    event: row.event,
    payload: row.payload,
    attempts: row.attempts,
    createdAt: row.created_at,
    url: row.url,
    secret: row.secret,
    active: row.active === 1,
  }))
}

export async function recordDeliverySuccess(
  db: D1Database,
  id: number,
  now = new Date(),
): Promise<void> {
  await db
    .prepare(
      `UPDATE webhook_delivery
          SET status = 'DELIVERED', attempts = attempts + 1,
              last_error = NULL, delivered_at = ?
        WHERE id = ?`,
    )
    .bind(now.toISOString(), id)
    .run()
}

/**
 * Records one failed attempt. The row stays PENDING until the attempt cap,
 * which is what makes the next drain a retry rather than a new delivery.
 * `lastError` is a status or a constant -- never a response body or a URL.
 */
export async function recordDeliveryFailure(
  db: D1Database,
  id: number,
  lastError: string,
  maxAttempts: number,
): Promise<void> {
  await db
    .prepare(
      `UPDATE webhook_delivery
          SET attempts = attempts + 1,
              last_error = ?,
              status = CASE WHEN attempts + 1 >= ? THEN 'FAILED' ELSE 'PENDING' END
        WHERE id = ?`,
    )
    .bind(lastError, maxAttempts, id)
    .run()
}

/** Terminal failure with no further attempt -- a disabled subscription. */
export async function markDeliveryFailed(
  db: D1Database,
  id: number,
  lastError: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE webhook_delivery
          SET status = 'FAILED', attempts = attempts + 1, last_error = ?
        WHERE id = ?`,
    )
    .bind(lastError, id)
    .run()
}

/** The delivery log, newest first -- the UI's read and the tests' evidence. */
export async function listWebhookDeliveries(
  db: D1Database,
  webhookId: string,
  limit = 20,
): Promise<WebhookDelivery[]> {
  const { results } = await db
    .prepare(
      `SELECT id, webhook_id, event, payload, status, attempts, last_error,
              created_at, delivered_at
         FROM webhook_delivery
        WHERE webhook_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ?`,
    )
    .bind(webhookId, limit)
    .all<{
      id: number
      webhook_id: string
      event: string
      payload: string
      status: WebhookDelivery['status']
      attempts: number
      last_error: string | null
      created_at: string
      delivered_at: string | null
    }>()

  return results.map((row) => ({
    id: row.id,
    webhookId: row.webhook_id,
    event: row.event,
    payload: row.payload,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    createdAt: row.created_at,
    deliveredAt: row.delivered_at,
  }))
}

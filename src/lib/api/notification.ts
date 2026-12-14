/**
 * The inbox API, the newsletter, and the mail queue.
 *
 * Every inbox endpoint resolves the profile from the SESSION WALLET, never from
 * the URL or body -- there is nothing to authorise beyond "your own inbox", and
 * an id taken from the caller would invite a check that could be forgotten. The
 * one id that does come from the URL, the notification id, is always paired
 * with that profile id in the WHERE clause, so a stranger's id is a 404 and
 * never a hint that it exists.
 *
 * The newsletter's public half is deliberately address-blind: subscribe always
 * answers `{ ok: true }` once the address parses, and confirm/unsubscribe speak
 * only about the token they were handed. Its admin half is counts and issues,
 * never the subscriber list.
 */

import { resolveAuthenticatedWallet } from '../auth/ownership'
import type { SessionConfig } from '../auth/session'
import { findProfileByOwnerId, type Profile } from '../db/profile'
import { drainEmailOutbox, mailQueueCounts } from '../notification/drain'
import {
  confirmExpiry,
  confirmationEmail,
  confirmNewsletterSubscriber,
  countNewsletterAudience,
  enqueueNewsletterMessages,
  generateNewsletterToken,
  hashNewsletterToken,
  insertNewsletterIssue,
  issueEmailBody,
  listConfirmedRecipients,
  listNewsletterIssues,
  MAX_NEWSLETTER_BODY,
  MAX_NEWSLETTER_SUBJECT,
  startNewsletterSubscription,
  unsubscribeLink,
  unsubscribeNewsletterSubscriber,
} from '../notification/newsletter'
import type { EmailSender } from '../notification/sender'
import {
  countNotifications,
  findNotificationPreference,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  upsertNotificationPreference,
  type NotificationPreference,
} from '../notification/store'
import type { KvLike } from '../security/kv'
import { validateEmail } from '../onboarding/email'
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

/* ── Newsletter: public ───────────────────────────────────────────────── */

/** One subscribe per address per minute; best effort, like recovery. */
const SUBSCRIBE_THROTTLE_SECONDS = 60

/**
 * `POST /api/newsletter/subscribe { email }`
 *
 * Always `{ ok: true }` once the address parses -- whether it was new, already
 * pending, already confirmed or previously unsubscribed. That is the whole
 * anti-oracle: the only observable difference is an email arriving in an inbox
 * the caller already controls.
 */
export async function handleSubscribeNewsletter(
  db: D1Database,
  request: Request,
  kv?: KvLike,
  now = Date.now(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.email : undefined
  if (typeof raw !== 'string') return invalidBody([{ field: 'email', reason: 'REQUIRED' }])

  const parsed = validateEmail(raw)
  if (!parsed.ok) return invalidBody([{ field: 'email', reason: parsed.reason }])

  const throttleKey = `newsletter-subscribe:${await hashNewsletterToken(parsed.email)}`
  if (kv) {
    try {
      if (await kv.get(throttleKey)) return json({ ok: true })
      await kv.put(throttleKey, '1', { expirationTtl: SUBSCRIBE_THROTTLE_SECONDS })
    } catch {
      // Store down: double opt-in still holds, only the repeat is not damped.
    }
  }

  const stamp = new Date(now).toISOString()
  const confirmToken = generateNewsletterToken()
  const started = await startNewsletterSubscription(
    db,
    {
      email: parsed.email,
      confirmTokenHash: await hashNewsletterToken(confirmToken),
      confirmExpiresAt: confirmExpiry(now),
      unsubscribeToken: generateNewsletterToken(),
    },
    stamp,
  )

  if (started.outcome === 'SEND_CONFIRMATION') {
    const message = confirmationEmail(confirmToken, new URL(request.url).origin)
    await enqueueNewsletterMessages(
      db,
      [
        {
          subscriberId: started.subscriberId,
          issueId: null,
          purpose: 'CONFIRMATION',
          subject: message.subject,
          body: message.body,
        },
      ],
      stamp,
    )
  }

  return json({ ok: true })
}

/** `POST /api/newsletter/confirm { token }` -- spends the link, once. */
export async function handleConfirmNewsletter(
  db: D1Database,
  request: Request,
  now = Date.now(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.token : undefined
  if (typeof raw !== 'string' || !raw.trim()) {
    return invalidBody([{ field: 'token', reason: 'REQUIRED' }])
  }

  const confirmed = await confirmNewsletterSubscriber(
    db,
    await hashNewsletterToken(raw),
    new Date(now).toISOString(),
  )

  return json({ ok: true, confirmed })
}

/** `POST /api/newsletter/unsubscribe { token }` -- idempotent. */
export async function handleUnsubscribeNewsletter(
  db: D1Database,
  request: Request,
  now = Date.now(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response

  const raw = isRecord(body.body) ? body.body.token : undefined
  if (typeof raw !== 'string' || !raw.trim()) {
    return invalidBody([{ field: 'token', reason: 'REQUIRED' }])
  }

  const unsubscribed = await unsubscribeNewsletterSubscriber(
    db,
    raw,
    new Date(now).toISOString(),
  )

  return json({ ok: true, unsubscribed })
}

/* ── Admin: the mail queue ────────────────────────────────────────────── */

/** `GET /api/admin/mail` -- counts only; the queue is not a place to read mail. */
export async function handleMailQueue(db: D1Database): Promise<Response> {
  return json(await mailQueueCounts(db))
}

/**
 * `POST /api/admin/mail/drain` -- deliver every due row once.
 *
 * The sender is resolved by the route from configuration and handed in, so a
 * deployment with no provider gets `{ sender: null, sent: 0, ... }` and its
 * rows stay PENDING: nothing is sent, nothing is lost.
 */
export async function handleDrainMail(
  db: D1Database,
  sender: EmailSender | null,
  options: { now?: number; limit?: number } = {},
): Promise<Response> {
  const result = await drainEmailOutbox(db, sender, options)
  return json({ ...result, counts: await mailQueueCounts(db) })
}

/* ── Admin: composing the newsletter ──────────────────────────────────── */

/** `GET /api/admin/newsletter` -- audience counts and past issues, no addresses. */
export async function handleNewsletterSummary(db: D1Database): Promise<Response> {
  const [audience, issues] = await Promise.all([
    countNewsletterAudience(db),
    listNewsletterIssues(db),
  ])
  return json({ audience, issues })
}

/**
 * `POST /api/admin/newsletter { subject, body }`
 *
 * Fans one issue out into the outbox: one row per CONFIRMED subscriber, each
 * with that subscriber's own unsubscribe link. PENDING addresses never get an
 * issue -- the drain re-checks, but the fan-out does not queue them in the
 * first place. The response is counts only, never the audience.
 */
export async function handleComposeNewsletter(
  db: D1Database,
  request: Request,
  actor: string | null,
  origin: string,
  now = Date.now(),
): Promise<Response> {
  const body = await readJsonBody(request)
  if (!body.ok) return body.response
  if (!isRecord(body.body)) return invalidBody([{ field: 'body', reason: 'EXPECTED_OBJECT' }])

  const subject = typeof body.body.subject === 'string' ? body.body.subject.trim() : ''
  const text = typeof body.body.body === 'string' ? body.body.body.trim() : ''

  const fields: { field: string; reason: string }[] = []
  if (!subject) fields.push({ field: 'subject', reason: 'REQUIRED' })
  else if (subject.length > MAX_NEWSLETTER_SUBJECT) fields.push({ field: 'subject', reason: 'TOO_LONG' })

  if (!text) fields.push({ field: 'body', reason: 'REQUIRED' })
  else if (text.length > MAX_NEWSLETTER_BODY) fields.push({ field: 'body', reason: 'TOO_LONG' })

  if (fields.length > 0) return invalidBody(fields)

  const stamp = new Date(now).toISOString()
  const recipients = await listConfirmedRecipients(db)

  // Nothing confirmed means nothing to record; an issue with no queue behind it
  // would only be noise in the history.
  if (recipients.length === 0) return json({ issueId: null, queued: 0, recipients: 0 }, 201)

  const issue = await insertNewsletterIssue(db, { subject, body: text, actor }, stamp)
  const queued = await enqueueNewsletterMessages(
    db,
    recipients.map((recipient) => ({
      subscriberId: recipient.id,
      issueId: issue.id,
      purpose: 'ISSUE' as const,
      subject,
      body: issueEmailBody(text, unsubscribeLink(origin, recipient.unsubscribeToken)),
    })),
    stamp,
  )

  return json({ issueId: issue.id, queued, recipients: recipients.length }, 201)
}

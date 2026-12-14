/**
 * F-049 / F-110: the newsletter, from subscription to issue.
 *
 * The shape is double opt-in and it is enforced in three places on purpose:
 *
 * 1. `POST /api/newsletter/subscribe` only ever creates (or refreshes) a
 *    PENDING row and queues a confirmation email. It answers the same thing
 *    whoever asks, so it is not a subscriber-list oracle.
 * 2. Confirming is a guarded UPDATE on a HASHED single-use token. Only then is
 *    the row CONFIRMED.
 * 3. The drain re-reads the row's status before every send, so an issue queued
 *    before an unsubscribe is dropped rather than delivered to a stale snapshot.
 *
 * The subscriber list is never returned by a public endpoint: subscribe answers
 * `{ ok: true }`, confirm/unsubscribe answer about the one token they spent, and
 * the admin summary is counts and issues only -- no addresses.
 *
 * Tokens: confirmation is stored as SHA-256 (a bearer credential, single use).
 * The unsubscribe token is stored as-is because every future issue has to link
 * it and a hash cannot be re-derived; it grants exactly one thing, leaving the
 * list, and it never appears in a response.
 */

import { normalizeEmail } from '../onboarding/email'

/** Long enough to survive a weekend inbox, short enough to be worthless later. */
export const NEWSLETTER_CONFIRM_TTL_HOURS = 48

export const MAX_NEWSLETTER_SUBJECT = 160
export const MAX_NEWSLETTER_BODY = 20_000

export type SubscriberStatus = 'PENDING' | 'CONFIRMED' | 'UNSUBSCRIBED'

function base64url(bytes: Uint8Array): string {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function generateNewsletterToken(): string {
  return base64url(crypto.getRandomValues(new Uint8Array(32)))
}

/** SHA-256 hex, domain-separated from every other hash in the app. */
export async function hashNewsletterToken(token: string): Promise<string> {
  const data = new TextEncoder().encode(`giftro-newsletter:${token.trim()}`)
  const digest = await crypto.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export function confirmExpiry(now = Date.now()): string {
  return new Date(now + NEWSLETTER_CONFIRM_TTL_HOURS * 60 * 60 * 1000).toISOString()
}

/**
 * The double opt-in mail. Carries the link, not the address: a forwarded
 * confirmation should not tell the forwarder which inbox asked.
 */
export function confirmationEmail(
  token: string,
  origin: string,
): { subject: string; body: string } {
  return {
    subject: 'Confirm your Giftro newsletter',
    body: [
      'Somebody asked to subscribe this inbox to the Giftro newsletter.',
      '',
      'Open this link to confirm:',
      `${origin}/digest/newsletter?confirm=${encodeURIComponent(token)}`,
      '',
      `The link works once and expires in ${NEWSLETTER_CONFIRM_TTL_HOURS} hours.`,
      'If it was not you, ignore this email -- nothing is subscribed until it is used.',
    ].join('\n'),
  }
}

/** One issue for one subscriber: the composed body plus the way out. */
export function issueEmailBody(body: string, unsubscribeLink: string): string {
  return [
    body.trim(),
    '',
    '--',
    'You get this because you confirmed a Giftro newsletter subscription.',
    `Unsubscribe: ${unsubscribeLink}`,
  ].join('\n')
}

export function unsubscribeLink(origin: string, token: string): string {
  return `${origin}/digest/newsletter?unsubscribe=${encodeURIComponent(token)}`
}

/* ── Subscribers ──────────────────────────────────────────────────────── */

export type Subscriber = {
  id: string
  email: string
  status: SubscriberStatus
  unsubscribeToken: string
}

type SubscriberRow = {
  id: string
  email: string
  status: SubscriberStatus
  unsubscribe_token: string
}

function toSubscriber(row: SubscriberRow): Subscriber {
  return {
    id: row.id,
    email: row.email,
    status: row.status,
    unsubscribeToken: row.unsubscribe_token,
  }
}

export async function findNewsletterSubscriberByEmail(
  db: D1Database,
  email: string,
): Promise<Subscriber | null> {
  const row = await db
    .prepare('SELECT id, email, status, unsubscribe_token FROM newsletter_subscriber WHERE email = ?')
    .bind(normalizeEmail(email))
    .first<SubscriberRow>()
  return row ? toSubscriber(row) : null
}

/**
 * Starts (or restarts) a subscription and says whether a confirmation mail is
 * warranted. A CONFIRMED address gets nothing: it already opted in, and the
 * caller answers generically either way. An UNSUBSCRIBED one becomes PENDING
 * again with fresh tokens, because opting back in is a new decision.
 *
 * Returns the row id so the caller can queue the confirmation without a second
 * read -- and without ever handing the address back out.
 */
export async function startNewsletterSubscription(
  db: D1Database,
  input: {
    email: string
    confirmTokenHash: string
    confirmExpiresAt: string
    unsubscribeToken: string
  },
  now = new Date().toISOString(),
): Promise<{ outcome: 'SEND_CONFIRMATION'; subscriberId: string } | { outcome: 'ALREADY_CONFIRMED' }> {
  const email = normalizeEmail(input.email)
  const existing = await findNewsletterSubscriberByEmail(db, email)
  if (existing?.status === 'CONFIRMED') return { outcome: 'ALREADY_CONFIRMED' }

  if (existing) {
    await db
      .prepare(
        `UPDATE newsletter_subscriber
            SET status = 'PENDING',
                confirm_token_hash = ?,
                confirm_expires_at = ?,
                unsubscribe_token = ?,
                confirmed_at = NULL,
                unsubscribed_at = NULL
          WHERE id = ?`,
      )
      .bind(
        input.confirmTokenHash,
        input.confirmExpiresAt,
        input.unsubscribeToken,
        existing.id,
      )
      .run()
    return { outcome: 'SEND_CONFIRMATION', subscriberId: existing.id }
  }

  const id = crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO newsletter_subscriber
         (id, email, status, confirm_token_hash, confirm_expires_at,
          unsubscribe_token, created_at, confirmed_at, unsubscribed_at)
       VALUES (?, ?, 'PENDING', ?, ?, ?, ?, NULL, NULL)`,
    )
    .bind(
      id,
      email,
      input.confirmTokenHash,
      input.confirmExpiresAt,
      input.unsubscribeToken,
      now,
    )
    .run()

  return { outcome: 'SEND_CONFIRMATION', subscriberId: id }
}

/**
 * Spends a confirmation token. The hash is cleared in the same statement, so a
 * replay matches nothing and two clicks race to one winner.
 */
export async function confirmNewsletterSubscriber(
  db: D1Database,
  tokenHash: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE newsletter_subscriber
          SET status = 'CONFIRMED',
              confirmed_at = ?,
              confirm_token_hash = NULL,
              confirm_expires_at = NULL
        WHERE confirm_token_hash = ?
          AND status = 'PENDING'
          AND confirm_expires_at > ?
        RETURNING id`,
    )
    .bind(now, tokenHash, now)
    .first<{ id: string }>()

  return row !== null
}

/** Idempotent: leaving twice is still leaving. */
export async function unsubscribeNewsletterSubscriber(
  db: D1Database,
  token: string,
  now = new Date().toISOString(),
): Promise<boolean> {
  const row = await db
    .prepare(
      `UPDATE newsletter_subscriber
          SET status = 'UNSUBSCRIBED',
              unsubscribed_at = COALESCE(unsubscribed_at, ?),
              confirm_token_hash = NULL,
              confirm_expires_at = NULL
        WHERE unsubscribe_token = ?
        RETURNING id`,
    )
    .bind(now, token.trim())
    .first<{ id: string }>()

  return row !== null
}

/* ── Issues ──────────────────────────────────────────────────────────── */

export type NewsletterIssueSummary = {
  id: string
  subject: string
  createdBy: string | null
  createdAt: string
  queued: number
}

export async function insertNewsletterIssue(
  db: D1Database,
  input: { subject: string; body: string; actor: string | null },
  now = new Date().toISOString(),
): Promise<{ id: string; createdAt: string }> {
  const id = crypto.randomUUID()
  await db
    .prepare(
      `INSERT INTO newsletter_issue (id, subject, body, created_by, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    )
    .bind(id, input.subject, input.body, input.actor, now)
    .run()
  return { id, createdAt: now }
}

/** Every CONFIRMED subscriber, with the token their issue's footer needs. */
export async function listConfirmedRecipients(
  db: D1Database,
): Promise<{ id: string; email: string; unsubscribeToken: string }[]> {
  const { results } = await db
    .prepare(
      `SELECT id, email, unsubscribe_token
         FROM newsletter_subscriber
        WHERE status = 'CONFIRMED'
        ORDER BY created_at, id`,
    )
    .all<{ id: string; email: string; unsubscribe_token: string }>()

  return results.map((row) => ({
    id: row.id,
    email: row.email,
    unsubscribeToken: row.unsubscribe_token,
  }))
}

/** One INSERT per recipient, batched; returns how many rows were queued. */
export async function enqueueNewsletterMessages(
  db: D1Database,
  rows: {
    subscriberId: string
    issueId: string | null
    purpose: 'CONFIRMATION' | 'ISSUE'
    subject: string
    body: string
  }[],
  now = new Date().toISOString(),
): Promise<number> {
  if (rows.length === 0) return 0

  const statements = rows.map((row) =>
    db
      .prepare(
        `INSERT INTO newsletter_outbox
           (id, subscriber_id, issue_id, purpose, subject, body, status, attempts, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'PENDING', 0, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        row.subscriberId,
        row.issueId,
        row.purpose,
        row.subject,
        row.body,
        now,
      ),
  )

  // D1 batches are sent whole; chunk so a large list is many small ones.
  const CHUNK = 100
  for (let index = 0; index < statements.length; index += CHUNK) {
    await db.batch(statements.slice(index, index + CHUNK))
  }

  return rows.length
}

export async function listNewsletterIssues(
  db: D1Database,
  limit = 20,
): Promise<NewsletterIssueSummary[]> {
  const { results } = await db
    .prepare(
      `SELECT i.id, i.subject, i.created_by, i.created_at,
              (SELECT COUNT(*) FROM newsletter_outbox o WHERE o.issue_id = i.id) AS queued
         FROM newsletter_issue i
        ORDER BY i.created_at DESC, i.id DESC
        LIMIT ?`,
    )
    .bind(limit)
    .all<{
      id: string
      subject: string
      created_by: string | null
      created_at: string
      queued: number
    }>()

  return results.map((row) => ({
    id: row.id,
    subject: row.subject,
    createdBy: row.created_by,
    createdAt: row.created_at,
    queued: row.queued,
  }))
}

export type NewsletterAudience = {
  pending: number
  confirmed: number
  unsubscribed: number
}

export async function countNewsletterAudience(db: D1Database): Promise<NewsletterAudience> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END), 0) AS confirmed,
              COALESCE(SUM(CASE WHEN status = 'UNSUBSCRIBED' THEN 1 ELSE 0 END), 0) AS unsubscribed
         FROM newsletter_subscriber`,
    )
    .first<NewsletterAudience>()

  return {
    pending: row?.pending ?? 0,
    confirmed: row?.confirmed ?? 0,
    unsubscribed: row?.unsubscribed ?? 0,
  }
}

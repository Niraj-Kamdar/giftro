/**
 * Draining the mail outboxes (F-146).
 *
 * Two queues share this code because they share one contract: pick the oldest
 * deliverable PENDING rows, resolve the address at send time, try once, and
 * record exactly what happened. A row is never deleted and a failure is never
 * silent.
 *
 * The rules that matter:
 *
 * - **No sender, no send.** `drainEmailOutbox(db, null)` returns immediately
 *   and touches nothing. This is checked here as well as at the route, because
 *   a caller that forgets to select a sender must not accidentally run.
 * - **The address is joined, never copied.** `account_email` for notification
 *   mail, `newsletter_subscriber` for the newsletter. Clearing an address or
 *   unsubscribing therefore stops queued mail too.
 * - **Unproven addresses are not used.** A NOTIFICATION row needs a verified
 *   address; only RECOVERY rows may go to an unverified one, because the link
 *   is what verifies it. An issue needs a CONFIRMED subscriber; a confirmation
 *   needs a PENDING one.
 * - **Retry is bounded.** A transient provider failure increments `attempts`
 *   and sets `next_attempt_at` with exponential backoff; at
 *   `MAX_DELIVERY_ATTEMPTS` the row becomes FAILED and stops being read.
 * - **Nothing sensitive is logged.** Row ids and fixed reason codes only --
 *   never a body (tokens live there) and never an address.
 */

import type { EmailSender } from './sender'

export const MAX_DELIVERY_ATTEMPTS = 5
export const BASE_RETRY_DELAY_MS = 60_000
export const MAX_RETRY_DELAY_MS = 60 * 60_000

/**
 * Delay before the next try, given the failure count just recorded. 1m, 2m,
 * 4m, 8m … capped at an hour. Pure, so it is tested without a clock.
 */
export function retryDelayMs(attemptsAfterFailure: number): number {
  if (attemptsAfterFailure <= 0) return BASE_RETRY_DELAY_MS
  return Math.min(BASE_RETRY_DELAY_MS * 2 ** (attemptsAfterFailure - 1), MAX_RETRY_DELAY_MS)
}

export type QueueCounts = { pending: number; sent: number; failed: number }

export type MailQueueCounts = {
  notification: QueueCounts
  newsletter: QueueCounts
  subscribers: { pending: number; confirmed: number; unsubscribed: number }
}

export type DrainResult = {
  /** The sender's label, or null when none was configured and nothing ran. */
  sender: string | null
  sent: number
  /** Rows that will never be retried: bad recipient state or exhausted retries. */
  failed: number
  /** Rows still PENDING, waiting out their backoff. */
  retried: number
}

type Queue = 'notification' | 'newsletter'

const TABLES: Record<Queue, string> = {
  notification: 'notification_outbox',
  newsletter: 'newsletter_outbox',
}

type NotificationCandidate = {
  id: string
  subject: string
  body: string
  attempts: number
  purpose: string
  email: string | null
  verified_at: string | null
}

type NewsletterCandidate = {
  id: string
  subject: string
  body: string
  attempts: number
  purpose: 'CONFIRMATION' | 'ISSUE'
  email: string
  subscriber_status: 'PENDING' | 'CONFIRMED' | 'UNSUBSCRIBED'
}

type Candidate =
  | { queue: 'notification'; row: NotificationCandidate }
  | { queue: 'newsletter'; row: NewsletterCandidate }

/** Why a row is not deliverable, as a fixed code stored in `last_error`. */
type SkipReason =
  | 'NO_ADDRESS'
  | 'UNVERIFIED_ADDRESS'
  | 'NOT_CONFIRMED'
  | 'ALREADY_CONFIRMED'
  | 'UNSUBSCRIBED'
  | 'SEND_FAILED'

function deliverable(candidate: Candidate): { to: string } | { reason: SkipReason } {
  if (candidate.queue === 'notification') {
    const row = candidate.row
    if (!row.email) return { reason: 'NO_ADDRESS' }
    // The magic link is the one mail allowed to reach an unproven address:
    // spending it is what proves the address.
    if (row.purpose !== 'RECOVERY' && !row.verified_at) return { reason: 'UNVERIFIED_ADDRESS' }
    return { to: row.email }
  }

  const row = candidate.row
  if (row.purpose === 'CONFIRMATION') {
    if (row.subscriber_status === 'CONFIRMED') return { reason: 'ALREADY_CONFIRMED' }
    if (row.subscriber_status === 'UNSUBSCRIBED') return { reason: 'UNSUBSCRIBED' }
    return { to: row.email }
  }

  if (row.subscriber_status === 'UNSUBSCRIBED') return { reason: 'UNSUBSCRIBED' }
  if (row.subscriber_status !== 'CONFIRMED') return { reason: 'NOT_CONFIRMED' }
  return { to: row.email }
}

async function markSent(db: D1Database, queue: Queue, id: string, at: string): Promise<void> {
  await db
    .prepare(
      `UPDATE ${TABLES[queue]}
          SET status = 'SENT', attempts = attempts + 1, sent_at = ?, last_error = NULL
        WHERE id = ?`,
    )
    .bind(at, id)
    .run()
}

async function markFailed(
  db: D1Database,
  queue: Queue,
  id: string,
  reason: SkipReason,
  counted = false,
): Promise<void> {
  // `counted` records the attempt that exhausted the retries; an eligibility
  // failure never reached the provider, so it must not inflate the count.
  await db
    .prepare(
      `UPDATE ${TABLES[queue]}
          SET status = 'FAILED', last_error = ?, attempts = attempts + ?
        WHERE id = ?`,
    )
    .bind(reason, counted ? 1 : 0, id)
    .run()
}

async function markRetry(
  db: D1Database,
  queue: Queue,
  id: string,
  attempts: number,
  nextAttemptAt: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE ${TABLES[queue]}
          SET attempts = ?, last_error = 'SEND_FAILED', next_attempt_at = ?
        WHERE id = ?`,
    )
    .bind(attempts, nextAttemptAt, id)
    .run()
}

/**
 * Delivers every due row once, oldest first. Callable with the real sender from
 * the admin route or a fake one from a test; never reads provider config itself.
 *
 * Manual and single-pass: two simultaneous drains could both read the same row
 * before either marks it, so an operator runs one at a time. A cron-driven
 * sender would need a claim step (a status the UPDATE can move atomically)
 * before it could run concurrently.
 */
export async function drainEmailOutbox(
  db: D1Database,
  sender: EmailSender | null,
  { now = Date.now(), limit = 50 }: { now?: number; limit?: number } = {},
): Promise<DrainResult> {
  // Fail closed: no configured sender means no work at all, not a no-op send.
  if (!sender) return { sender: null, sent: 0, failed: 0, retried: 0 }

  const at = new Date(now).toISOString()
  const [notifications, newsletters] = await Promise.all([
    db
      .prepare(
        `SELECT o.id, o.subject, o.body, o.attempts, o.purpose,
                e.email, e.verified_at
           FROM notification_outbox o
           LEFT JOIN account_email e ON e.profile_id = o.profile_id
          WHERE o.status = 'PENDING'
            AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= ?)
          ORDER BY o.created_at, o.id
          LIMIT ?`,
      )
      .bind(at, limit)
      .all<NotificationCandidate>(),
    db
      .prepare(
        `SELECT o.id, o.subject, o.body, o.attempts, o.purpose,
                s.email, s.status AS subscriber_status
           FROM newsletter_outbox o
           JOIN newsletter_subscriber s ON s.id = o.subscriber_id
          WHERE o.status = 'PENDING'
            AND (o.next_attempt_at IS NULL OR o.next_attempt_at <= ?)
          ORDER BY o.created_at, o.id
          LIMIT ?`,
      )
      .bind(at, limit)
      .all<NewsletterCandidate>(),
  ])

  const candidates: Candidate[] = [
    ...notifications.results.map((row): Candidate => ({ queue: 'notification', row })),
    ...newsletters.results.map((row): Candidate => ({ queue: 'newsletter', row })),
  ]

  const result: DrainResult = { sender: sender.name, sent: 0, failed: 0, retried: 0 }

  for (const candidate of candidates) {
    const target = deliverable(candidate)
    const { queue, row } = candidate

    if ('reason' in target) {
      // A terminal state, not a retry: retrying would never change the answer.
      await markFailed(db, queue, row.id, target.reason)
      result.failed += 1
      continue
    }

    try {
      await sender.send({ to: target.to, subject: row.subject, text: row.body })
      await markSent(db, queue, row.id, at)
      result.sent += 1
    } catch {
      const attempts = row.attempts + 1
      if (attempts >= MAX_DELIVERY_ATTEMPTS) {
        await markFailed(db, queue, row.id, 'SEND_FAILED', true)
        result.failed += 1
      } else {
        await markRetry(
          db,
          queue,
          row.id,
          attempts,
          new Date(now + retryDelayMs(attempts)).toISOString(),
        )
        result.retried += 1
      }
      // Ids and counts only: the provider's error can quote the recipient.
      console.warn(`[mail] ${queue} delivery failed (attempt ${attempts}) for ${row.id}`)
    }
  }

  return result
}

async function countQueue(db: D1Database, table: string): Promise<QueueCounts> {
  const row = await db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN status = 'SENT' THEN 1 ELSE 0 END), 0) AS sent,
              COALESCE(SUM(CASE WHEN status = 'FAILED' THEN 1 ELSE 0 END), 0) AS failed
         FROM ${table}`,
    )
    .first<QueueCounts>()

  return { pending: row?.pending ?? 0, sent: row?.sent ?? 0, failed: row?.failed ?? 0 }
}

/**
 * What the admin queue shows: counts only. Deliberately no subjects, bodies or
 * addresses -- the queue is not a place to read people's mail.
 */
export async function mailQueueCounts(db: D1Database): Promise<MailQueueCounts> {
  const [notification, newsletter, subscribers] = await Promise.all([
    countQueue(db, 'notification_outbox'),
    countQueue(db, 'newsletter_outbox'),
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN status = 'PENDING' THEN 1 ELSE 0 END), 0) AS pending,
                COALESCE(SUM(CASE WHEN status = 'CONFIRMED' THEN 1 ELSE 0 END), 0) AS confirmed,
                COALESCE(SUM(CASE WHEN status = 'UNSUBSCRIBED' THEN 1 ELSE 0 END), 0) AS unsubscribed
           FROM newsletter_subscriber`,
      )
      .first<MailQueueCounts['subscribers']>(),
  ])

  return {
    notification,
    newsletter,
    subscribers: {
      pending: subscribers?.pending ?? 0,
      confirmed: subscribers?.confirmed ?? 0,
      unsubscribed: subscribers?.unsubscribed ?? 0,
    },
  }
}

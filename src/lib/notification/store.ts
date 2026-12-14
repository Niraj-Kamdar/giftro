/**
 * Notification rows and their preferences.
 *
 * A notification is addressed to a PROFILE, not a wallet, because that is what
 * the rest of the app resolves a session to -- and marking one read is a write
 * that must be checked against the same owner the inbox was listed for.
 * Everything here takes the profile id from the caller, which already proved
 * it owns it; none of these functions accepts an id from a request body.
 *
 * The email address is never stored here. `notification_outbox` rows carry a
 * profile id and a future sender joins `account_email` at delivery time, so
 * clearing an address also stops queued mail to it.
 */

export type NotificationKind =
  | 'BADGE_ISSUED'
  | 'BADGE_CLAIMED'
  | 'ORG_REQUEST_APPROVED'
  | 'ORG_REQUEST_REJECTED'
  | 'PROFILE_MINTED'
  // F-129/F-130. The CHECK in migration 0023 lists these too; the two must
  // agree or an insert fails at the database.
  | 'HANDLE_RECLAIMED'
  | 'IMPERSONATION_REVIEW'

export type Notification = {
  id: string
  kind: NotificationKind
  title: string
  body: string | null
  href: string | null
  /** `null` means unread. */
  readAt: string | null
  createdAt: string
}

export type NotificationPreference = {
  inApp: boolean
  email: boolean
}

/** No row means this, and it is the shape the API answers with either way. */
export const DEFAULT_NOTIFICATION_PREFERENCE: NotificationPreference = {
  inApp: true,
  email: false,
}

/**
 * Why a queued mail exists. NOTIFICATION is an event notice and may only reach
 * a verified address; RECOVERY is the magic link that verifies one.
 */
export type OutboxPurpose = 'NOTIFICATION' | 'RECOVERY'

export type OutboxEntry = {
  id: string
  profileId: string
  notificationId: string | null
  purpose: OutboxPurpose
  subject: string
  body: string
  status: 'PENDING' | 'SENT' | 'FAILED'
  attempts: number
  lastError: string | null
  nextAttemptAt: string | null
  sentAt: string | null
  createdAt: string
}

type NotificationRow = {
  id: string
  profile_id: string
  kind: NotificationKind
  title: string
  body: string | null
  href: string | null
  read_at: string | null
  created_at: string
}

type OutboxRow = {
  id: string
  profile_id: string
  notification_id: string | null
  purpose: OutboxPurpose
  subject: string
  body: string
  status: OutboxEntry['status']
  attempts: number
  last_error: string | null
  next_attempt_at: string | null
  sent_at: string | null
  created_at: string
}

function toNotification(row: NotificationRow): Notification {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    body: row.body,
    href: row.href,
    readAt: row.read_at,
    createdAt: row.created_at,
  }
}

function toOutboxEntry(row: OutboxRow): OutboxEntry {
  return {
    id: row.id,
    profileId: row.profile_id,
    notificationId: row.notification_id,
    purpose: row.purpose,
    subject: row.subject,
    body: row.body,
    status: row.status,
    attempts: row.attempts,
    lastError: row.last_error,
    nextAttemptAt: row.next_attempt_at,
    sentAt: row.sent_at,
    createdAt: row.created_at,
  }
}

/* ── Inbox ─────────────────────────────────────────────────────────────── */

export async function insertNotification(
  db: D1Database,
  input: {
    profileId: string
    kind: NotificationKind
    title: string
    body: string | null
    href: string | null
  },
  now = new Date().toISOString(),
): Promise<Notification> {
  const row = await db
    .prepare(
      `INSERT INTO notification (id, profile_id, kind, title, body, href, read_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, NULL, ?)
       RETURNING *`,
    )
    .bind(
      crypto.randomUUID(),
      input.profileId,
      input.kind,
      input.title,
      input.body,
      input.href,
      now,
    )
    .first<NotificationRow>()

  return toNotification(row!)
}

export async function listNotifications(
  db: D1Database,
  profileId: string,
  { limit, offset }: { limit: number; offset: number },
): Promise<Notification[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM notification
        WHERE profile_id = ?
        ORDER BY created_at DESC, id DESC
        LIMIT ? OFFSET ?`,
    )
    .bind(profileId, limit, offset)
    .all<NotificationRow>()

  return results.map(toNotification)
}

export async function countNotifications(
  db: D1Database,
  profileId: string,
): Promise<{ total: number; unread: number }> {
  const row = await db
    .prepare(
      `SELECT COUNT(*) AS total,
              COALESCE(SUM(CASE WHEN read_at IS NULL THEN 1 ELSE 0 END), 0) AS unread
         FROM notification
        WHERE profile_id = ?`,
    )
    .bind(profileId)
    .first<{ total: number; unread: number }>()

  return { total: row?.total ?? 0, unread: row?.unread ?? 0 }
}

export type MarkReadResult = 'READ' | 'ALREADY_READ' | 'NOT_FOUND'

/**
 * Owner-scoped and idempotent. The UPDATE carries `profile_id` so a stranger's
 * id changes nothing; the follow-up read only distinguishes "yours, already
 * read" (a success) from "not yours" (a 404 that reveals nothing).
 */
export async function markNotificationRead(
  db: D1Database,
  id: string,
  profileId: string,
  now = new Date().toISOString(),
): Promise<MarkReadResult> {
  const updated = await db
    .prepare(
      `UPDATE notification
          SET read_at = ?
        WHERE id = ? AND profile_id = ? AND read_at IS NULL
        RETURNING id`,
    )
    .bind(now, id, profileId)
    .first<{ id: string }>()

  if (updated) return 'READ'

  const owned = await db
    .prepare('SELECT id FROM notification WHERE id = ? AND profile_id = ?')
    .bind(id, profileId)
    .first<{ id: string }>()

  return owned ? 'ALREADY_READ' : 'NOT_FOUND'
}

/** Returns how many rows moved, which is 0 for an already-empty inbox. */
export async function markAllNotificationsRead(
  db: D1Database,
  profileId: string,
  now = new Date().toISOString(),
): Promise<number> {
  const result = await db
    .prepare('UPDATE notification SET read_at = ? WHERE profile_id = ? AND read_at IS NULL')
    .bind(now, profileId)
    .run()

  return result.meta.changes ?? 0
}

/* ── Preferences ──────────────────────────────────────────────────────── */

export async function findNotificationPreference(
  db: D1Database,
  profileId: string,
): Promise<NotificationPreference> {
  const row = await db
    .prepare('SELECT in_app, email FROM notification_preference WHERE profile_id = ?')
    .bind(profileId)
    .first<{ in_app: number; email: number }>()

  if (!row) return DEFAULT_NOTIFICATION_PREFERENCE
  return { inApp: row.in_app === 1, email: row.email === 1 }
}

export async function upsertNotificationPreference(
  db: D1Database,
  profileId: string,
  patch: Partial<NotificationPreference>,
  now = new Date().toISOString(),
): Promise<NotificationPreference> {
  const current = await findNotificationPreference(db, profileId)
  const next: NotificationPreference = {
    inApp: patch.inApp ?? current.inApp,
    email: patch.email ?? current.email,
  }

  await db
    .prepare(
      `INSERT INTO notification_preference (profile_id, in_app, email, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (profile_id) DO UPDATE SET
         in_app = excluded.in_app,
         email = excluded.email,
         updated_at = excluded.updated_at`,
    )
    .bind(profileId, next.inApp ? 1 : 0, next.email ? 1 : 0, now)
    .run()

  return next
}

/* ── Email outbox ─────────────────────────────────────────────────────── */

/**
 * Queues one email. The caller has already checked the preference and that an
 * address exists; nothing here copies that address, so the outbox cannot
 * outlive it.
 *
 * `purpose` defaults to NOTIFICATION, which is the kind the drain refuses to
 * send to an unverified address. Recovery passes RECOVERY explicitly because
 * the link is what verifies the address.
 */
export async function enqueueNotificationEmail(
  db: D1Database,
  input: {
    profileId: string
    notificationId: string | null
    subject: string
    body: string
    purpose?: OutboxPurpose
  },
  now = new Date().toISOString(),
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO notification_outbox (
         id, profile_id, notification_id, purpose, subject, body, status, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, 'PENDING', ?)`,
    )
    .bind(
      crypto.randomUUID(),
      input.profileId,
      input.notificationId,
      input.purpose ?? 'NOTIFICATION',
      input.subject,
      input.body,
      now,
    )
    .run()
}

/** For tests and a future sender; never exposed through the API. */
export async function listNotificationOutbox(
  db: D1Database,
  profileId: string,
): Promise<OutboxEntry[]> {
  const { results } = await db
    .prepare(
      `SELECT * FROM notification_outbox
        WHERE profile_id = ?
        ORDER BY created_at DESC, id DESC`,
    )
    .bind(profileId)
    .all<OutboxRow>()

  return results.map(toOutboxEntry)
}

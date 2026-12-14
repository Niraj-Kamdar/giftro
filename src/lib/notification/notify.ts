/**
 * The write side: turn a real event into an inbox row (and, when asked, one
 * queued email).
 *
 * Two rules this module keeps so the flows that call it stay untouched:
 *
 * - **A notification never fails the event it describes.** A badge was issued
 *   whether or not the inbox write succeeded, so failures are logged and
 *   swallowed rather than thrown back into the request. The event is the
 *   transaction; this is a side record of it.
 * - **Preferences are read, never assumed.** In-app off means no row, email on
 *   means an outbox row only when `account_email` holds an address that was
 *   actually verified by spending a recovery link. An unproven address is not
 *   mailed; the recovery flow is how it becomes proven.
 */

import { findBadgeTemplateById, type Badge } from '../db/badge'
import type { OrgRequest } from '../db/orgRequest'
import { findProfileById, findProfileByOwnerId, type Profile } from '../db/profile'
import { findAccountEmailRecord } from '../onboarding/account'
import {
  enqueueNotificationEmail,
  findNotificationPreference,
  insertNotification,
  type NotificationKind,
} from './store'

export type NotifyInput = {
  profileId: string
  kind: NotificationKind
  title: string
  body?: string | null
  href?: string | null
}

/**
 * Writes one event to one profile's inbox and outbox.
 *
 * Deliberately not transactional with the caller's write: it runs after, and a
 * failure here is a missing notification, never a rolled-back badge. The log is
 * the only trace, which is the right trade for a record that can be re-derived
 * from the audit tables.
 */
export async function notify(db: D1Database, input: NotifyInput): Promise<void> {
  try {
    const preference = await findNotificationPreference(db, input.profileId)
    if (!preference.inApp && !preference.email) return

    const notification = preference.inApp
      ? await insertNotification(db, {
          profileId: input.profileId,
          kind: input.kind,
          title: input.title,
          body: input.body ?? null,
          href: input.href ?? null,
        })
      : null

    if (preference.email) {
      const address = await findAccountEmailRecord(db, input.profileId)
      // Verified only: queuing to an address nobody proved would mail a
      // stranger, and the drain would refuse it anyway.
      if (address?.verifiedAt) {
        await enqueueNotificationEmail(db, {
          profileId: input.profileId,
          notificationId: notification?.id ?? null,
          subject: input.title,
          body: input.body ?? input.title,
        })
      }
    }
  } catch (error) {
    // Deliberately not the error object: a D1 failure can quote the SQL and
    // its bound values, and the bound values here include the message body
    // (which carries recovery and unsubscribe tokens). The event itself
    // already happened, so a missing notification is the only consequence.
    console.error('notification write failed', error instanceof Error ? error.name : 'unknown')
  }
}

/* ── Event helpers ────────────────────────────────────────────────────── */

/** A badge landed on somebody's sheet. Pending badges have no profile yet. */
export async function notifyBadgeIssued(
  db: D1Database,
  input: { issuer: Profile; templateName: string; badge: Badge },
): Promise<void> {
  if (!input.badge.recipientProfileId) return

  await notify(db, {
    profileId: input.badge.recipientProfileId,
    kind: 'BADGE_ISSUED',
    title: `Badge issued: ${input.templateName}`,
    body: `${input.issuer.displayName} issued you ${input.templateName}.`,
    href: `/badge/${input.badge.id}`,
  })
}

/**
 * A pending badge was attached to a profile. The recipient is the one who
 * pressed claim and is looking at the result; the issuer is the one who could
 * not otherwise know it happened.
 */
export async function notifyBadgeClaimed(
  db: D1Database,
  input: { badge: Badge; claimer: Profile },
): Promise<void> {
  const issuer = await findProfileById(db, input.badge.issuerProfileId)
  if (!issuer) return

  const template = await findBadgeTemplateById(db, input.badge.templateId)
  await notify(db, {
    profileId: issuer.id,
    kind: 'BADGE_CLAIMED',
    title: 'Badge claimed',
    body: `${input.claimer.displayName} claimed ${template?.name ?? 'a badge'} you issued.`,
    href: `/badge/${input.badge.id}`,
  })
}

/**
 * The admin answered an org request. On approval the newest owned profile is
 * the org itself; on rejection only an existing profile can receive anything,
 * because the inbox is addressed to profiles.
 */
export async function notifyOrgRequestDecision(
  db: D1Database,
  input: { request: OrgRequest; createdProfile: Profile | null },
): Promise<void> {
  const { request, createdProfile } = input
  if (!request.ownerId) return

  const target = (await findProfileByOwnerId(db, request.ownerId)) ?? createdProfile ?? null
  if (!target) return

  if (request.status === 'APPROVED') {
    await notify(db, {
      profileId: target.id,
      kind: 'ORG_REQUEST_APPROVED',
      title: 'Org request approved',
      body: `giftro.fun/${request.handle} is live.`,
      href: `/${request.handle}`,
    })
    return
  }

  if (request.status === 'REJECTED') {
    await notify(db, {
      profileId: target.id,
      kind: 'ORG_REQUEST_REJECTED',
      title: 'Org request declined',
      body: request.decisionNote ?? `Your request for ${request.handle} was declined.`,
      href: '/orgs',
    })
  }
}

/** A verified mint was recorded. */
export async function notifyProfileMinted(db: D1Database, profile: Profile): Promise<void> {
  await notify(db, {
    profileId: profile.id,
    kind: 'PROFILE_MINTED',
    title: 'Profile minted',
    body: `${profile.handle} is now soulbound on Solana.`,
    href: `/${profile.handle}`,
  })
}

/**
 * F-129: an admin reclaimed the handle. Sent TO the incumbent, after the
 * rename, so its href is the new handle -- a notice that links to the URL that
 * no longer belongs to them would be worse than none.
 */
export async function notifyHandleReclaimed(
  db: D1Database,
  input: { profile: Profile; previousHandle: string },
): Promise<void> {
  await notify(db, {
    profileId: input.profile.id,
    kind: 'HANDLE_RECLAIMED',
    title: `Your handle ${input.previousHandle} was reclaimed`,
    body: `An admin review moved you to giftro.fun/${input.profile.handle}. Your profile, quests and badges are unchanged.`,
    href: `/${input.profile.handle}`,
  })
}

/**
 * F-130: the two impersonation outcomes that say something to a person.
 * `DISMISS` says nothing (there is nothing to act on) and `RENAME` already
 * sent `HANDLE_RECLAIMED` to the renamed profile.
 */
export async function notifyImpersonationReview(
  db: D1Database,
  input: {
    profileId: string
    outcome: 'REQUEST_CHANGE' | 'VERIFY_REAL'
    /** The impostor's handle for VERIFY_REAL, the recipient's for REQUEST_CHANGE. */
    handle: string
  },
): Promise<void> {
  const copy =
    input.outcome === 'REQUEST_CHANGE'
      ? {
          title: 'Change your profile',
          body: `An admin reviewed a report about giftro.fun/${input.handle} and asked you to change the name or bio that impersonates someone.`,
        }
      : {
          title: 'You were verified as the real account',
          body: `An admin reviewed your report about giftro.fun/${input.handle} and confirmed you are the real one.`,
        }

  await notify(db, {
    profileId: input.profileId,
    kind: 'IMPERSONATION_REVIEW',
    ...copy,
    href: `/${input.handle}`,
  })
}

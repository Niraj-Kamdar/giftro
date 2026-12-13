/**
 * Shared seeding for the org/badge integration suites.
 *
 * Every suite here needs the same three things -- a profile, a template, an
 * issued badge -- and each one goes through the real db layer rather than raw
 * SQL, so a test failure points at product code instead of at a fixture that
 * drifted from it.
 */

import { env } from 'cloudflare:workers'
import { insertBadgeTemplate, issueBadge, type BadgeTemplate } from '../../src/lib/db/badge'
import { insertProfile, type Profile } from '../../src/lib/db/profile'
import type { BadgeKind } from '../../src/lib/validation/badge'
import type { ProfileCreate } from '../../src/lib/validation/profile'

/** Fixed clock: fixtures are deterministic and created_at never races. */
export const T0 = '2026-01-01T00:00:00.000Z'

/** `2026-01-02T00:00:00.000Z`, for ordering rows that share a column. */
export const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}T00:00:00.000Z`

export async function seedProfile(
  handle: string,
  kind: 'USER' | 'ORG' = 'USER',
  extra: Partial<ProfileCreate> = {},
  ownerId: string | null = null,
  now = T0,
): Promise<Profile> {
  const result = await insertProfile(
    env.DB,
    { handle, kind, displayName: handle.toUpperCase(), joinedOn: '2026-01-01', ...extra },
    ownerId,
    now,
  )
  if (!result.ok) throw new Error(`could not seed ${handle}: ${result.reason}`)
  return result.profile
}

export async function addTemplate(
  org: Profile,
  kind: BadgeKind,
  name: string,
): Promise<BadgeTemplate> {
  const result = await insertBadgeTemplate(env.DB, org.id, { kind, name, description: null }, T0)
  if (!result.ok) throw new Error(`could not create template: ${result.reason}`)
  return result.template
}

export async function issue(
  template: BadgeTemplate,
  recipient: { recipientProfileId?: string; recipientWallet?: string },
  status: 'CLAIMED' | 'PENDING' = 'CLAIMED',
) {
  const result = await issueBadge(
    env.DB,
    {
      templateId: template.id,
      issuerProfileId: template.issuerProfileId,
      recipientProfileId: recipient.recipientProfileId ?? null,
      recipientWallet: recipient.recipientWallet ?? null,
      status,
      claimCode: status === 'PENDING' ? 'ABCDEFGHJK' : null,
      note: null,
    },
    T0,
  )
  if (!result.ok) throw new Error(`could not issue: ${result.reason}`)
  return result.badge
}

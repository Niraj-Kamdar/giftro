/**
 * The D1 half of the F-111 widget: the same Aura sources the sheet renders,
 * in one round trip, reduced to the three numbers the SVG shows.
 *
 * Nothing new is stored or counted. Level is the sheet's own derivation
 * (quests + claimed badges + linked-account base + the vouch ledger), and the
 * badge count is the claimed badges the sheet already lists.
 */

import { baseAuraFromAccounts } from '../aura/score'
import { ledgerAuraByProfile } from '../db/auraLedger'
import { listBadgesByProfileId } from '../db/badge'
import { listLinkedAccountsByProfileId } from '../db/aura'
import { findProfileWithQuestsByHandle } from '../db/profile'
import { badgeAuraTotal } from '../validation/badge'
import { deriveProgression, publicQuests } from '../sheet/view'
import { normalizeHandle } from '../validation/handle'
import type { WidgetInput } from './widget'

export async function loadWidgetInput(
  db: D1Database,
  rawHandle: string,
  origin: string,
): Promise<WidgetInput | null> {
  const handle = normalizeHandle(rawHandle)
  const sheet = await findProfileWithQuestsByHandle(db, handle, { publicOnly: true })
  if (!sheet) return null

  const profile = sheet.profile
  const [badges, linkedAccounts, ledgerAura] = await Promise.all([
    listBadgesByProfileId(db, profile.id),
    listLinkedAccountsByProfileId(db, profile.id),
    ledgerAuraByProfile(db, profile.id),
  ])

  const progression = deriveProgression(
    publicQuests(sheet.quests),
    badgeAuraTotal(badges),
    baseAuraFromAccounts(linkedAccounts),
    ledgerAura.get(profile.id) ?? 0,
  )

  return {
    handle: profile.handle,
    displayName: profile.displayName,
    level: progression.level,
    badges: badges.length,
    origin,
  }
}

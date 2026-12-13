// The whole sheet, composed from a profile and its quests. This is what the
// `/[handle]` route renders and the only thing that knows the panel order.

import { useMemo, useState, type ReactNode } from 'react'
import type { BadgeOnSheet } from '../../lib/db/badge'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { cardFromProfile } from '../../lib/card/render'
import { useIsOwner } from '../../hooks/useIsOwner'
import { resolveBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import { deriveProgression, pinnedQuests, profileUrl, questAuraTotal } from '../../lib/sheet/view'
import { badgeAuraTotal } from '../../lib/validation/badge'
import { MintCallout } from '../mint/MintLauncher'
import { AuraPanel, IdentityBlock, ProgressionStrip, QuestLog, ShareStrip } from './panels'
import { BadgeWall } from './badges'
import { BannerPanel } from './shared'
import { Shell } from './Shell'

export function Sheet({
  profile: served,
  quests,
  badges = [],
  baseAura = 0,
  nav,
}: {
  profile: Profile
  quests: Quest[]
  /** Issued claims, already filtered to claimed and unrevoked. */
  badges?: BadgeOnSheet[]
  /**
   * The linked-account half of Aura, derived from stored GitHub signals by
   * `lib/aura` on the server. A number here, never a stored Aura.
   */
  baseAura?: number
  /** Extra top-bar controls. Only /preview uses this, for its sheet switcher. */
  nav?: ReactNode
}) {
  // A completed mint replaces the served profile in place, so the callout goes
  // and the badge appears without a reload. Matched on id rather than held
  // unconditionally: /preview swaps the `profile` prop between fixtures, and a
  // mint state left over from the previous one would follow it across.
  const [minted, setMinted] = useState<Profile | null>(null)
  const profile = minted?.id === served.id ? minted : served

  const isOwner = useIsOwner(profile)
  const badgeAura = useMemo(() => badgeAuraTotal(badges), [badges])
  const questAura = useMemo(() => questAuraTotal(quests), [quests])
  const progression = useMemo(
    () => deriveProgression(quests, badgeAura, baseAura),
    [quests, badgeAura, baseAura],
  )
  const pinned = useMemo(() => pinnedQuests(quests), [quests])
  const card = useMemo(() => cardFromProfile(profile), [profile])

  // The socials and the role line are derived from the identity here too, not
  // only in the editor. Deriving in one place and storing in the other meant a
  // profile whose banner was authored before its comms rendered with no marks
  // at all — and could only be fixed by opening the editor and pressing save.
  //
  // useAnimationFrames restarts whenever the config identity changes, so this
  // must be memoised or the banner reboots on every render of the page.
  const banner = useMemo(
    () =>
      syncBannerToIdentity(resolveBannerConfig(profile.bannerConfig), {
        title: profile.title ?? '',
        comms: profile.comms,
      }),
    [profile.bannerConfig, profile.title, profile.comms],
  )

  const url = profileUrl(profile.handle)
  // Each pencil opens the tab that edits the panel it sits on — the editor
  // reads the fragment. A single `/edit` link dropped you on identity and made
  // you find the right tab yourself.
  const editHref = isOwner ? `/${profile.handle}/edit` : undefined
  const tabHref = (tab: string) => (editHref ? `${editHref}#${tab}` : undefined)
  const isOrg = profile.kind === 'ORG'

  return (
    <Shell
      url={url}
      level={progression.level}
      railText={`${isOrg ? 'ORG' : 'SHEET'} · ${profile.handle.toUpperCase()}`}
      editHref={editHref}
      nav={nav}
    >
      {/* Owner-only, and only while unminted. A visitor is never shown it —
          they cannot mint this sheet, and being asked to would read as a
          paywall on a page that is free. */}
      {isOwner && !profile.mint && <MintCallout profile={profile} onMinted={setMinted} />}

      <IdentityBlock profile={profile} progression={progression} url={url} />
      <BannerPanel
        config={banner}
        accent={isOrg ? 'aqua' : 'lavender'}
        editHref={tabHref('banner')}
        bannerUrl={profile.bannerUrl}
      />
      <ProgressionStrip progression={progression} badgeCount={badges.length} badgeAura={badgeAura} />
      <AuraPanel baseAura={baseAura} questAura={questAura} badgeAura={badgeAura} />
      <QuestLog
        pinned={pinned}
        total={quests.length}
        totalXp={progression.totalXp}
        editHref={tabHref('quests')}
      />
      <BadgeWall badges={badges} />
      <ShareStrip url={url} card={card} profile={profile} isOwner={isOwner} onMinted={setMinted} />
    </Shell>
  )
}

// The whole sheet, composed from a profile and its quests. This is what the
// `/[handle]` route renders and the only thing that knows the panel order.

import { useMemo, type ReactNode } from 'react'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { resolveBannerConfig } from '../../lib/sheet/banner'
import { deriveProgression, pinnedQuests, profileUrl } from '../../lib/sheet/view'
import { BadgeWall, IdentityBlock, ProgressionStrip, QuestLog, ShareStrip } from './panels'
import { BannerPanel } from './shared'
import { Shell } from './Shell'

export function Sheet({
  profile,
  quests,
  editable = false,
  nav,
}: {
  profile: Profile
  quests: Quest[]
  /** Drives whether the edit affordances render at all. */
  editable?: boolean
  /** Extra top-bar controls. Only /preview uses this, for its sheet switcher. */
  nav?: ReactNode
}) {
  const progression = useMemo(() => deriveProgression(quests), [quests])
  const pinned = useMemo(() => pinnedQuests(quests), [quests])

  // useAnimationFrames restarts whenever the config identity changes, so this
  // must be memoised or the banner reboots on every render of the page.
  const banner = useMemo(() => resolveBannerConfig(profile.bannerConfig), [profile.bannerConfig])

  const url = profileUrl(profile.handle)
  const editHref = editable ? `/${profile.handle}/edit` : undefined
  const isOrg = profile.kind === 'ORG'

  const bootLines = useMemo(
    () => [
      `> giftro.sheet --open ${profile.handle}`,
      `> loading ${isOrg ? 'org' : 'character'} sheet … ok`,
      `> quests posted: ${quests.length}`,
      `> SHEET READY ▓▓▓▓▓▓▓▓▓▓ 100%`,
    ],
    [profile.handle, isOrg, quests.length],
  )

  return (
    <Shell
      bootLines={bootLines}
      subtitle={isOrg ? 'ORG SHEET // v2.1' : 'CHARACTER SHEET // v2.1'}
      url={url}
      level={progression.level}
      railText={`${isOrg ? 'ORG' : 'SHEET'} · ${profile.handle.toUpperCase()}`}
      editHref={editHref}
      nav={nav}
    >
      <IdentityBlock profile={profile} progression={progression} url={url} />
      <BannerPanel
        config={banner}
        accent={isOrg ? 'aqua' : 'lavender'}
        editHref={editHref}
        bannerUrl={profile.bannerUrl}
      />
      <ProgressionStrip progression={progression} />
      <QuestLog
        pinned={pinned}
        total={quests.length}
        totalXp={progression.totalXp}
        editHref={editHref}
      />
      <BadgeWall />
      <ShareStrip url={url} />
    </Shell>
  )
}

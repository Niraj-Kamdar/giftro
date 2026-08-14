// The whole sheet, composed from a profile and its quests. This is what the
// `/[handle]` route renders and the only thing that knows the panel order.

import { useMemo, type ReactNode } from 'react'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { cardFromProfile } from '../../lib/card/render'
import { resolveBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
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
  const card = useMemo(() => cardFromProfile(profile, progression), [profile, progression])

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
  const editHref = editable ? `/${profile.handle}/edit` : undefined
  const tabHref = (tab: string) => (editHref ? `${editHref}#${tab}` : undefined)
  const isOrg = profile.kind === 'ORG'

  return (
    <Shell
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
        editHref={tabHref('banner')}
        bannerUrl={profile.bannerUrl}
      />
      <ProgressionStrip progression={progression} />
      <QuestLog
        pinned={pinned}
        total={quests.length}
        totalXp={progression.totalXp}
        editHref={tabHref('quests')}
      />
      <BadgeWall />
      <ShareStrip url={url} card={card} />
    </Shell>
  )
}

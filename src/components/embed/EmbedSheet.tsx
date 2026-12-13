// The sheet as a widget: the same panels, none of the site's chrome.
//
// Deliberately NOT <Sheet>: that composes Shell, which carries the sticky header
// (wordmark, search, account control), the share strip and the mint callout --
// all of it either navigation or an action that only makes sense on the real
// page. An embed is framed on somebody else's site, so it gets the content and
// nothing that could act on the visitor's behalf.
//
// Composed from the same prop-driven panels as Sheet.tsx so the two cannot
// drift visually, and from the same pure derivations so the numbers agree.
// Private fields (owner wallet, mint state, analytics) are simply never read
// here -- nothing in these panels renders them.

import { useMemo } from 'react'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { resolveBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import { deriveProgression, pinnedQuests, profileUrl } from '../../lib/sheet/view'
import { BadgeWall, IdentityBlock, ProgressionStrip, QuestLog } from '../sheet/panels'
import { BannerPanel } from '../sheet/shared'

export function EmbedSheet({ profile, quests }: { profile: Profile; quests: Quest[] }) {
  const progression = useMemo(() => deriveProgression(quests), [quests])
  const pinned = useMemo(() => pinnedQuests(quests), [quests])

  // Same reason as Sheet.tsx: useAnimationFrames restarts whenever the config
  // identity changes, so an un-memoised object would reboot the banner on every
  // render.
  const banner = useMemo(
    () =>
      syncBannerToIdentity(resolveBannerConfig(profile.bannerConfig), {
        title: profile.title ?? '',
        comms: profile.comms,
      }),
    [profile.bannerConfig, profile.title, profile.comms],
  )

  return (
    <div className="relative min-h-screen overflow-x-hidden bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="deco-scan absolute inset-0 opacity-40" />
      </div>

      <main className="relative z-10 mx-auto grid max-w-[900px] grid-cols-1 gap-3 p-3 lg:grid-cols-12">
        <IdentityBlock profile={profile} progression={progression} url={profileUrl(profile.handle)} />
        <BannerPanel
          config={banner}
          accent={profile.kind === 'ORG' ? 'aqua' : 'lavender'}
          bannerUrl={profile.bannerUrl}
        />
        <ProgressionStrip progression={progression} />
        <QuestLog pinned={pinned} total={quests.length} totalXp={progression.totalXp} />
        <BadgeWall />
      </main>
    </div>
  )
}

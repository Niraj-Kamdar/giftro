import { badgeCount, bannerConfig, identity, level, profileUrl, quests } from './data'
import { BannerPanel } from './shared'
import { BadgeWall, IdentityBlock, ProgressionStrip, QuestLog, ShareStrip } from './panels'
import { Shell, type SheetRoute } from './Shell'

const BOOT_LINES = [
  '> giftro.sheet --open niraj',
  '> loading sheet … ok',
  `> quests posted: ${quests.length}`,
  `> badges claimed: ${badgeCount}`,
  '> SHEET READY ▓▓▓▓▓▓▓▓▓▓ 100%',
]

export function CharacterSheet({ onRoute }: { onRoute: (r: SheetRoute) => void }) {
  return (
    <Shell
      route="individual"
      onRoute={onRoute}
      bootLines={BOOT_LINES}
      subtitle="CHARACTER SHEET // v2.1"
      url={profileUrl}
      level={level}
      railText={`SHEET-0001 · ${identity.joined}`}
    >
      <IdentityBlock />
      <BannerPanel config={bannerConfig} accent="lavender" />
      <ProgressionStrip />
      <QuestLog />
      <BadgeWall />
      <ShareStrip />
    </Shell>
  )
}

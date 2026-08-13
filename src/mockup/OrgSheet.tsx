import {
  events,
  memberCount,
  org,
  orgBannerConfig,
  orgLevel,
  orgQuests,
  orgUrl,
} from './orgData'
import { BannerPanel } from '../components/sheet/shared'
import {
  EventsPanel,
  IssuancePanel,
  MembersPanel,
  OrgIdentityBlock,
  OrgProgression,
  OrgQuestLog,
  OrgShareStrip,
} from './orgPanels'
import { Shell } from '../components/sheet/Shell'

const BOOT_LINES = [
  '> giftro.sheet --open superteam-th',
  '> loading org sheet … ok',
  `> members: ${memberCount}`,
  `> events run: ${events.length}`,
  `> quests posted: ${orgQuests.length}`,
  '> SHEET READY ▓▓▓▓▓▓▓▓▓▓ 100%',
]

export function OrgSheet({ nav }: { nav?: React.ReactNode }) {
  return (
    <Shell
      nav={nav}
      bootLines={BOOT_LINES}
      subtitle="ORG SHEET // v2.1"
      url={orgUrl}
      level={orgLevel}
      railText={`ORG-0042 · ${org.joined}`}
    >
      <OrgIdentityBlock />
      <BannerPanel config={orgBannerConfig} accent="aqua" />
      <OrgProgression />
      <MembersPanel />
      <EventsPanel />
      <IssuancePanel />
      <OrgQuestLog />
      <OrgShareStrip />
    </Shell>
  )
}

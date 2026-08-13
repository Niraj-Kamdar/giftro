import { org, orgBannerConfig, orgLevel, orgUrl } from './orgData'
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

export function OrgSheet({ nav }: { nav?: React.ReactNode }) {
  return (
    <Shell
      nav={nav}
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

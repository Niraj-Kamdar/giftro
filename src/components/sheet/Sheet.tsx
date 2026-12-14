// The whole sheet, composed from a profile and its quests. This is what the
// `/[handle]` route renders and the only thing that knows the panel order.

import { Fragment, useMemo, useState, type ReactNode } from 'react'
import type { BadgeOnSheet } from '../../lib/db/badge'
import type { EndorsementOnSheet } from '../../lib/db/endorsement'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { cardFromProfile } from '../../lib/card/render'
import { useIsOwner } from '../../hooks/useIsOwner'
import { resolveBannerConfig, syncBannerToIdentity } from '../../lib/sheet/banner'
import {
  panelOrder,
  resolveAppearance,
  type SheetPanel,
} from '../../lib/sheet/appearance'
import {
  deriveProgression,
  pinnedQuests,
  profileUrl,
  questAuraTotal,
  type AuraLedgerMovement,
} from '../../lib/sheet/view'
import { badgeAuraTotal } from '../../lib/validation/badge'
import { MintCallout } from '../mint/MintLauncher'
import { AuraPanel, IdentityBlock, ProgressionStrip, QuestLog, SectionsBlock, ShareStrip } from './panels'
import { BadgeWall } from './badges'
import { EndorsementsBlock } from './endorsements'
import { BannerPanel } from './shared'
import { Shell } from './Shell'

export function Sheet({
  profile: served,
  quests,
  badges = [],
  snsName = null,
  endorsements = [],
  baseAura = 0,
  vouchAura = 0,
  auraHistory = [],
  nav,
  preview = false,
  visitor = false,
}: {
  profile: Profile
  quests: Quest[]
  /** Issued claims, already filtered to claimed and unrevoked. */
  badges?: BadgeOnSheet[]
  /** The owner wallet's SNS name, resolved server-side; null when it has none. */
  snsName?: string | null
  /** Other people's written endorsements, visible ones only. */
  endorsements?: EndorsementOnSheet[]
  /**
   * The linked-account half of Aura, derived from stored GitHub signals by
   * `lib/aura` on the server. A number here, never a stored Aura.
   */
  baseAura?: number
  /**
   * The vouch ledger's sum for this profile: cycle movements, contests and
   * vesting releases. May be negative; the progression clamps the total.
   */
  vouchAura?: number
  /** The ledger rows behind that sum, newest first, for the history chart. */
  auraHistory?: AuraLedgerMovement[]
  /** Extra top-bar controls. Only /preview uses this, for its sheet switcher. */
  nav?: ReactNode
  /**
   * Renders the sheet without site chrome or owner actions, for the editor's
   * live appearance preview. The panel composition is the same code either
   * way, which is the point: a preview that had its own ordering would stop
   * being a preview of anything.
   */
  preview?: boolean
  /**
   * F-012: render exactly what a signed-out visitor sees, without signing out.
   * It forces `isOwner` false for the whole tree -- the mint callout, the edit
   * pencils, the share menu's owner-only parts all read that one value -- so the
   * preview cannot drift from the real visitor view the way a second renderer
   * would.
   */
  visitor?: boolean
}) {
  // A completed mint replaces the served profile in place, so the callout goes
  // and the badge appears without a reload. Matched on id rather than held
  // unconditionally: /preview swaps the `profile` prop between fixtures, and a
  // mint state left over from the previous one would follow it across.
  const [minted, setMinted] = useState<Profile | null>(null)
  const profile = minted?.id === served.id ? minted : served

  const owner = useIsOwner(profile)
  const isOwner = visitor ? false : owner
  const appearance = useMemo(() => resolveAppearance(profile.appearance), [profile.appearance])
  const badgeAura = useMemo(() => badgeAuraTotal(badges), [badges])
  const questAura = useMemo(() => questAuraTotal(quests), [quests])
  const progression = useMemo(
    () => deriveProgression(quests, badgeAura, baseAura, vouchAura),
    [quests, badgeAura, baseAura, vouchAura],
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

  // Every panel is built once, then placed by the layout. Reordering the array
  // is the whole of a layout variant: no panel has a second version, so a
  // theme or layout can never drift from what the standard sheet shows.
  const panels: Record<SheetPanel, ReactNode> = {
    identity: (
      <IdentityBlock
        profile={profile}
        progression={progression}
        url={url}
        snsName={snsName}
      />
    ),
    banner: (
      <BannerPanel
        config={banner}
        accent={isOrg ? 'aqua' : 'lavender'}
        editHref={tabHref('banner')}
        bannerUrl={profile.bannerUrl}
      />
    ),
    progression: (
      <ProgressionStrip progression={progression} badgeCount={badges.length} badgeAura={badgeAura} />
    ),
    aura: (
      <AuraPanel
        baseAura={baseAura}
        questAura={questAura}
        badgeAura={badgeAura}
        vouchAura={vouchAura}
        history={auraHistory}
      />
    ),
    quests: (
      <QuestLog
        pinned={pinned}
        total={quests.length}
        totalXp={progression.totalXp}
        editHref={tabHref('quests')}
      />
    ),
    sections: <SectionsBlock sections={profile.sections} />,
    badges: <BadgeWall badges={badges} />,
    share: (
      <ShareStrip
        url={url}
        card={card}
        profile={profile}
        isOwner={isOwner}
        onMinted={setMinted}
      />
    ),
  }

  return (
    <Shell
      url={url}
      level={progression.level}
      railText={`${isOrg ? 'ORG' : 'SHEET'} · ${profile.handle.toUpperCase()}`}
      editHref={editHref}
      nav={nav}
      appearance={appearance}
      chrome={!preview}
    >
      {/* Owner-only, and only while unminted. A visitor is never shown it —
          they cannot mint this sheet, and being asked to would read as a
          paywall on a page that is free. */}
      {!preview && isOwner && !profile.mint && (
        <div className="lg:col-span-12" data-print-hide>
          <MintCallout profile={profile} onMinted={setMinted} />
        </div>
      )}

      {panelOrder(appearance.layout).map((id) => (
        <Fragment key={id}>{panels[id]}</Fragment>
      ))}

      {/* Outside the layout's panel list on purpose: adding a `SheetPanel` id
          would change every layout and its snapshot for one optional block.
          It sits last, spans the grid, and renders nothing it was not given. */}
      <EndorsementsBlock
        key={profile.id}
        target={{ id: profile.id, handle: profile.handle, displayName: profile.displayName }}
        endorsements={endorsements}
        readOnly={preview || visitor}
      />
    </Shell>
  )
}

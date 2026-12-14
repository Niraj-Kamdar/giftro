// The signed-in "you already have a sheet" state: the same identity and XP
// the sheet itself shows, in miniature, with the two links the app exists to
// offer — go look at it, or go change it.

import { useEffect, useState } from 'react'
import { ArrowRight, Pencil } from '../icons'
import { Avatar } from '../sheet/avatar'
import { Panel } from '../sheet/ui'
import { PrimaryButton, SecondaryButton } from '../forms/controls'
import { api } from '../../lib/api/client'
import type { Profile } from '../../lib/db/profile'
import type { Quest } from '../../lib/db/quest'
import { avatarSeed, deriveProgression } from '../../lib/sheet/view'
import { formatNumber } from '../../lib/format'
import { Skeleton } from '../ui/Skeleton'

export function MyProfileCard({ profile }: { profile: Profile }) {
  const [quests, setQuests] = useState<Quest[] | null>(null)

  useEffect(() => {
    let cancelled = false
    void (async () => {
      const result = await api.get<Quest[]>(
        `/api/profile/${encodeURIComponent(profile.handle)}/quests`,
      )
      if (!cancelled) setQuests(result.ok ? result.value : [])
    })()
    return () => {
      cancelled = true
    }
  }, [profile.handle])

  const progression = deriveProgression(quests ?? [])

  return (
    <Panel accent="aqua" className="mx-auto max-w-md" bodyClass="p-5">
      <div className="flex items-center gap-4">
        <Avatar
          seed={avatarSeed(profile)}
          level={progression.level}
          pct={progression.fraction}
          size="h-16 w-16"
          label={null}
        />
        <div className="min-w-0 flex-1">
          <div className="font-display text-[9px] tracking-[0.2em] text-white/55">
            giftro.fun/{profile.handle}
          </div>
          <div className="truncate font-display text-lg leading-tight font-bold text-white">
            {profile.displayName}
          </div>
          {profile.title && (
            <div className="truncate text-[12px] text-white/55">{profile.title}</div>
          )}
        </div>
      </div>

      {quests !== null ? (
        <div className="mt-4 flex items-baseline justify-between font-data text-[11px] text-white/55">
          <span>
            {formatNumber(progression.totalXp)} AURA · LVL {progression.level}
          </span>
          <span>{quests.length} quests</span>
        </div>
      ) : (
        <div className="mt-4 flex items-center justify-between" aria-busy="true">
          <Skeleton className="h-3 w-28" />
          <Skeleton className="h-3 w-16" />
        </div>
      )}

      <div className="mt-5 flex gap-2">
        <SecondaryButton href={`/${profile.handle}`} className="flex-1">
          VIEW <ArrowRight className="h-3.5 w-3.5 rtl:rotate-180" />
        </SecondaryButton>
        <PrimaryButton href={`/${profile.handle}/edit`} className="flex-1">
          <Pencil className="h-3.5 w-3.5" /> EDIT
        </PrimaryButton>
      </div>
    </Panel>
  )
}

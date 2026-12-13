// F-069: the verified mark, reviewed by a human.
//
// Reached from the admin dashboard, which sits behind Cloudflare Access. The
// endpoint it calls lives under /api/admin, so the middleware gate covers it
// too; this component never decides who may verify, it only asks.
//
// Verification is not a badge and is not for sale: it is one boolean on the
// org's profile, and every badge that org ever issued renders the check.

import { useEffect, useState } from 'react'
import { api } from '../../lib/api/client'
import type { OrgSummary } from '../../lib/db/badge'
import { BadgeCheck, Building2, Loader2 } from '../icons'
import { FormError } from '../forms/controls'
import { Chip } from '../sheet/ui'

export function OrgVerification() {
  const [orgs, setOrgs] = useState<OrgSummary[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      const result = await api.get<{ orgs: OrgSummary[] }>('/api/admin/orgs')
      if (cancelled) return
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      setError('')
      setOrgs(result.value.orgs)
    }
    void run()
    return () => {
      cancelled = true
    }
  }, [])

  const toggle = async (org: OrgSummary) => {
    setBusy(org.id)
    setError('')
    const result = await api.post<{ id: string; verified: boolean }>(
      `/api/admin/org/${org.id}/verify`,
      { verified: !org.verified },
    )
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setOrgs((rows) =>
      rows.map((row) => (row.id === org.id ? { ...row, verified: result.value.verified } : row)),
    )
  }

  return (
    <div className="cut-sm slab">
      <div className="flex items-center gap-2.5 border-b border-white/8 px-4 py-2.5">
        <Building2 className="h-3.5 w-3.5 text-aqua-500" />
        <h2 className="font-display text-[11px] font-semibold tracking-[0.28em] text-white/85">
          ORG VERIFICATION
        </h2>
        <span className="mx-1 h-px flex-1 bg-gradient-to-r from-white/12 to-transparent" />
        <span className="font-data text-[10px] text-white/55">{orgs.length} ORGS</span>
      </div>

      <div className="px-4 py-3">
        <p className="font-data text-[10px] leading-relaxed text-white/55">
          The verified mark is a human review of who the org is, never a purchase.
          Toggling it re-renders every badge the org issued.
        </p>
        {error && (
          <div className="mt-3">
            <FormError message={error} />
          </div>
        )}
      </div>

      {orgs.length === 0 ? (
        <p className="px-4 pb-8 text-center font-data text-[11px] text-white/55">
          No org profiles yet.
        </p>
      ) : (
        <ul className="divide-y divide-white/8">
          {orgs.map((org) => (
            <li key={org.id} className="flex flex-wrap items-center gap-2 px-4 py-3">
              <a
                href={`/${org.handle}`}
                className="min-w-0 flex-1 truncate font-display text-[12px] tracking-[0.12em] text-white hover:text-aqua-500"
              >
                @{org.handle}
              </a>
              <span className="font-data text-[9px] text-white/45">
                {org.badgeCount} badges · {org.memberCount + 1} with access
              </span>
              {org.verified ? (
                <Chip accent="aqua">
                  <BadgeCheck className="mr-1 inline h-3 w-3 align-[-1px]" />
                  VERIFIED
                </Chip>
              ) : (
                <Chip>UNVERIFIED</Chip>
              )}
              <button
                type="button"
                onClick={() => void toggle(org)}
                disabled={busy === org.id}
                className={`cut-sm border px-2.5 py-1.5 font-display text-[10px] tracking-[0.16em] transition disabled:opacity-40 ${
                  org.verified
                    ? 'border-pink-500/35 text-pink-500 hover:bg-pink-500/10'
                    : 'border-aqua-500/35 text-aqua-500 hover:bg-aqua-500/10'
                }`}
              >
                {busy === org.id ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : org.verified ? (
                  'UNVERIFY'
                ) : (
                  'VERIFY'
                )}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

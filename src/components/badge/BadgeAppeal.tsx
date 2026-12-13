// F-132: the recipient's side of a disputed badge.
//
// Deliberately does NOT mount a WalletProvider. An appeal is an authenticated
// POST, and the session cookie is already the identity -- the same reason
// `AccountControl` reads `useSession` before anybody clicks. Submitting needs
// no signature, so dragging Privy and the wallet adapter onto a public badge
// page would be pure cost. Signing in happens in the header, which is already
// on the page.
//
// The form grants nothing: the API checks that the caller is the badge's
// recipient (wallet or profile owner), and says so with a 403 either way.

import { useState } from 'react'
import { useSession } from '../../hooks/useSession'
import { api } from '../../lib/api/client'
import type { BadgeDisputeStatus } from '../../lib/db/badge'
import { Field, FormError, PrimaryButton, TextArea } from '../forms/controls'
import { AlertTriangle, Check, Loader2 } from '../icons'

export function BadgeAppeal({
  badgeId,
  disputeStatus,
  appealable,
}: {
  badgeId: string
  disputeStatus: BadgeDisputeStatus
  /** Claimed and not revoked -- the states an appeal makes sense in. */
  appealable: boolean
}) {
  const { checked, address } = useSession()
  const [status, setStatus] = useState<BadgeDisputeStatus>(disputeStatus)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')

  if (!appealable) return null

  const submit = async () => {
    setBusy(true)
    setError('')
    setMessage('')
    const result = await api.post<{ disputeStatus: BadgeDisputeStatus }>(
      `/api/badge/${badgeId}/dispute`,
      { reason },
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setStatus('OPEN')
    setReason('')
    setMessage('Appeal received. An admin will review it.')
  }

  return (
    <div className="cut edge mt-4 p-px">
      <div className="cut glass p-4 md:p-5">
        <div className="flex items-center gap-2">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-banana-500" />
          <h2 className="font-display text-[11px] tracking-[0.2em] text-white/80">
            DISPUTE THIS BADGE
          </h2>
        </div>

        {status === 'OPEN' ? (
          <p className="mt-3 font-data text-[11px] leading-relaxed text-banana-500">
            This badge is flagged as disputed while an admin reviews it. The
            on-chain token cannot be revoked, so the flag is what changes how
            Giftro shows the claim.
          </p>
        ) : (
          <>
            <p className="mt-2 font-data text-[11px] leading-relaxed text-white/55">
              If this badge is wrong, misleading or was not meant for you, say
              why. An admin reviews every appeal, and a minted badge can be
              flagged even though the token itself is permanent.
              {status === 'CLEARED'
                ? ' A previous appeal was reviewed and cleared; a new one reopens it.'
                : ''}
            </p>

            {!checked ? (
              <p className="mt-3 font-data text-[10px] text-white/40">Checking your wallet…</p>
            ) : !address ? (
              <p className="mt-3 font-data text-[10px] leading-relaxed text-white/40">
                Sign in with the wallet this badge belongs to (the control in the
                header) to appeal it.
              </p>
            ) : (
              <div className="mt-3 space-y-3">
                <Field label="WHY" hint="kept to you and the admins">
                  <TextArea
                    value={reason}
                    onChange={setReason}
                    rows={3}
                    maxLength={1000}
                    placeholder="This badge was issued to the wrong person…"
                  />
                </Field>
                {error && <FormError message={error} />}
                {message && (
                  <p className="flex items-start gap-1.5 font-data text-[10px] text-aqua-500">
                    <Check className="mt-px h-3 w-3 shrink-0" /> {message}
                  </p>
                )}
                <PrimaryButton
                  onClick={() => void submit()}
                  disabled={busy || reason.trim().length === 0}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <AlertTriangle className="h-3.5 w-3.5" />
                  )}
                  SUBMIT APPEAL
                </PrimaryButton>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

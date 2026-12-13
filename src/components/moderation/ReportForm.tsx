// The public reporting form, and the block controls that belong beside it.
//
// One island rather than two because both need the same two facts (who is
// signed in, what they have blocked) and a second island would ask for them
// again. Deliberately does NOT mount WalletProvider: `useSession` reads the
// cookie, and signing in happens at /app -- this page only needs to know
// whether somebody already is.

import { useEffect, useState } from 'react'
import { AlertTriangle, Check, Loader2 } from '../icons'
import { api } from '../../lib/api/client'
import { useSession } from '../../hooks/useSession'
import type { BlockedProfile } from '../../lib/db/moderation'
import {
  MAX_REPORT_NOTE_LENGTH,
  REPORT_REASONS,
  REPORT_REASON_LABELS,
  type ReportReason,
} from '../../lib/moderation/report'
import {
  Choice,
  Field,
  FormError,
  PrimaryButton,
  SecondaryButton,
  TextArea,
  TextInput,
} from '../forms/controls'

export type ReportTarget = { handle: string; displayName: string }

export function ReportForm({
  target,
  initialHandle = '',
}: {
  target: ReportTarget | null
  initialHandle?: string
}) {
  const { checked, address, profile } = useSession()

  const [handle, setHandle] = useState(target?.handle ?? initialHandle)
  const [reason, setReason] = useState<ReportReason | ''>('')
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  const [blocked, setBlocked] = useState<BlockedProfile[] | null>(null)
  const [blockBusy, setBlockBusy] = useState(false)
  const [blockError, setBlockError] = useState('')

  // Only signed-in visitors have a block list; anyone else gets the form alone.
  useEffect(() => {
    if (!checked || !address) return
    let cancelled = false
    api.get<{ blocked: BlockedProfile[] }>('/api/block').then((result) => {
      if (!cancelled && result.ok) setBlocked(result.value.blocked)
    })
    return () => {
      cancelled = true
    }
  }, [checked, address])

  const targetBlocked = target ? (blocked?.some((entry) => entry.handle === target.handle) ?? false) : false

  const submit = async () => {
    const subject = target?.handle ?? handle.trim()
    if (!subject) {
      setError('Enter the handle you want to report.')
      return
    }
    if (!reason) {
      setError('Pick a reason.')
      return
    }

    setSending(true)
    setError('')
    const result = await api.post<{ id: string }>('/api/report', {
      handle: subject,
      reason,
      note: note.trim() || null,
    })
    setSending(false)

    if (result.ok) setSent(true)
    else setError(result.error.message)
  }

  const toggleBlock = async () => {
    if (!target) return
    setBlockBusy(true)
    setBlockError('')

    const result = targetBlocked
      ? await api.delete<undefined>('/api/block', { handle: target.handle })
      : await api.post<{ blocked: boolean; handle: string }>('/api/block', {
          handle: target.handle,
        })

    setBlockBusy(false)
    if (!result.ok) {
      setBlockError(result.error.message)
      return
    }

    setBlocked((current) => {
      const list = current ?? []
      return targetBlocked
        ? list.filter((entry) => entry.handle !== target.handle)
        : [{ handle: target.handle, displayName: target.displayName, createdAt: '' }, ...list]
    })
  }

  const unblock = async (entry: BlockedProfile) => {
    setBlockBusy(true)
    setBlockError('')
    const result = await api.delete<undefined>('/api/block', { handle: entry.handle })
    setBlockBusy(false)
    if (!result.ok) {
      setBlockError(result.error.message)
      return
    }
    setBlocked((current) => (current ?? []).filter((row) => row.handle !== entry.handle))
  }

  return (
    <div className="space-y-6">
      <section className="cut-sm slab space-y-4 p-5">
        <h2 className="font-display text-[11px] tracking-[0.2em] text-white/70">THE REPORT</h2>

        {target ? (
          <p className="font-data text-[12px] text-white/55">
            About{' '}
            <a
              href={`/${target.handle}`}
              className="text-aqua-500 transition hover:text-white"
            >
              giftro.fun/{target.handle}
            </a>{' '}
            · {target.displayName}
          </p>
        ) : (
          <Field label="HANDLE" hint="the giftro you are reporting">
            <TextInput value={handle} onChange={setHandle} placeholder="niraj" maxLength={32} />
          </Field>
        )}

        <Field label="REASON">
          <Choice
            options={REPORT_REASONS.map((value) => ({
              value,
              label: REPORT_REASON_LABELS[value],
            }))}
            value={reason}
            onChange={setReason}
          />
        </Field>

        <Field
          label="WHAT HAPPENED"
          hint={`optional, up to ${MAX_REPORT_NOTE_LENGTH} characters`}
        >
          <TextArea
            value={note}
            onChange={setNote}
            maxLength={MAX_REPORT_NOTE_LENGTH}
            rows={4}
            placeholder="Links, dates, anything an admin would need to judge this."
          />
        </Field>

        {error && <FormError message={error} />}

        {sent ? (
          <p className="cut-sm flex items-center gap-2 border border-aqua-500/35 bg-aqua-500/8 px-3 py-2 font-data text-[11px] text-aqua-500">
            <Check className="h-3.5 w-3.5 shrink-0" /> Report received. An admin will
            review it.
          </p>
        ) : (
          <>
            {checked && !address && (
              <p className="cut-sm border border-white/10 bg-black/30 px-3 py-2 font-data text-[11px] leading-relaxed text-white/55">
                <AlertTriangle className="mr-1.5 inline h-3 w-3 text-banana-500" />
                You need to be signed in to report.{' '}
                <a href="/app" className="text-aqua-500 hover:text-white">
                  Connect a wallet at /app
                </a>{' '}
                and come back here.
              </p>
            )}

            {checked && address && !profile && (
              <p className="cut-sm border border-white/10 bg-black/30 px-3 py-2 font-data text-[11px] leading-relaxed text-white/55">
                This wallet has no giftro yet.{' '}
                <a href="/new" className="text-aqua-500 hover:text-white">
                  Claim a handle
                </a>{' '}
                first.
              </p>
            )}

            <PrimaryButton onClick={submit} disabled={sending || !address}>
              {sending ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" /> SENDING
                </>
              ) : (
                <>SEND REPORT</>
              )}
            </PrimaryButton>
          </>
        )}
      </section>

      {(target || (blocked && blocked.length > 0)) && (
        <section className="cut-sm slab space-y-3 p-5">
          <h2 className="font-display text-[11px] tracking-[0.2em] text-white/70">BLOCK</h2>

          {target && (
            <p className="font-data text-[11px] leading-relaxed text-white/55">
              Blocking removes {target.displayName} from <em>your</em> search results. It
              does not hide your giftro from them, stop either of you opening the other's
              page, or notify anybody. It is a visibility preference, not a privacy
              boundary.
            </p>
          )}

          {blockError && <FormError message={blockError} />}

          {target &&
            (checked && address && profile ? (
              <SecondaryButton onClick={toggleBlock} disabled={blockBusy}>
                {blockBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" /> SAVING
                  </>
                ) : targetBlocked ? (
                  'UNBLOCK THIS PROFILE'
                ) : (
                  'BLOCK THIS PROFILE'
                )}
              </SecondaryButton>
            ) : (
              <p className="font-data text-[11px] text-white/40">
                Sign in with a wallet that owns a giftro to block profiles.
              </p>
            ))}

          {blocked && blocked.length > 0 && (
            <div className="space-y-2 border-t border-white/8 pt-3">
              <p className="font-display text-[9px] tracking-[0.2em] text-white/35">
                BLOCKED
              </p>
              {blocked.map((entry) => (
                <div key={entry.handle} className="flex items-center gap-2">
                  <a
                    href={`/${entry.handle}`}
                    className="flex-1 truncate font-data text-[11px] text-white/55 transition hover:text-white"
                  >
                    {entry.handle} · {entry.displayName}
                  </a>
                  <button
                    type="button"
                    disabled={blockBusy}
                    onClick={() => unblock(entry)}
                    className="font-display text-[9px] tracking-[0.18em] text-white/40 transition hover:text-pink-500 disabled:opacity-40"
                  >
                    UNBLOCK
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  )
}

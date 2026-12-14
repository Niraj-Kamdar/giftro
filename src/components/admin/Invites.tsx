// F-034: invite waves and the codes that gate signups.
//
// A wave is the campaign (a beta cohort, a partner, an event) and a code is one
// seat-limited key inside it. The plaintext code exists in exactly one response,
// ever -- the server stores only its hash -- so the created-code box is the only
// copy and says so.
//
// The endpoints behind this are Access-gated in the middleware; this component
// authenticates nothing itself and never sees a code it did not just create.

import { useEffect, useState } from 'react'
import {
  Check,
  Copy,
  Loader2,
  Plus,
  Trash2,
  Users,
} from '../icons'
import { Field, FormError, PrimaryButton, SecondaryButton, TextInput } from '../forms/controls'
import { api } from '../../lib/api/client'

type InviteCode = {
  id: string
  waveId: string
  label: string | null
  maxUses: number
  uses: number
  expiresAt: string | null
  createdAt: string
  createdBy: string | null
  revokedAt: string | null
}

type InviteWave = {
  id: string
  name: string
  gated: boolean
  createdBy: string | null
  createdAt: string
  archivedAt: string | null
  codes: InviteCode[]
}

const day = (iso: string | null): string => (iso ? iso.slice(0, 10) : 'never')

/** A code's state as one word, so the list scans without reading dates. */
function codeState(code: InviteCode): { label: string; tone: string } {
  if (code.revokedAt) return { label: 'REVOKED', tone: 'text-white/35' }
  if (code.expiresAt && Date.parse(code.expiresAt) <= Date.now()) {
    return { label: 'EXPIRED', tone: 'text-banana-500' }
  }
  if (code.uses >= code.maxUses) return { label: 'EXHAUSTED', tone: 'text-white/35' }
  return { label: 'LIVE', tone: 'text-aqua-500' }
}

export function Invites() {
  const [waves, setWaves] = useState<InviteWave[] | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string | null>('load')

  const [waveName, setWaveName] = useState('')
  const [waveGated, setWaveGated] = useState(true)

  /** The one-time plaintext code, held in memory only. */
  const [issued, setIssued] = useState<{ code: string; label: string | null } | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let cancelled = false
    void api.get<{ waves: InviteWave[] }>('/api/admin/invites').then((result) => {
      if (cancelled) return
      setBusy(null)
      if (result.ok) setWaves(result.value.waves)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const createWave = async () => {
    setBusy('wave')
    setError('')
    const result = await api.post<InviteWave>('/api/admin/invites', {
      name: waveName.trim(),
      gated: waveGated,
    })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setWaves((current) => [{ ...result.value, codes: [] }, ...(current ?? [])])
    setWaveName('')
  }

  const issueCode = async (
    waveId: string,
    input: { label: string; maxUses: number; expiresAt: string | null },
  ) => {
    setBusy(waveId)
    setError('')
    const result = await api.post<{ code: string; invite: InviteCode }>(
      '/api/admin/invites/codes',
      { waveId, ...input },
    )
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return false
    }
    setIssued({ code: result.value.code, label: result.value.invite.label })
    setCopied(false)
    setWaves(
      (current) =>
        current?.map((wave) =>
          wave.id === waveId
            ? { ...wave, codes: [result.value.invite, ...wave.codes] }
            : wave,
        ) ?? null,
    )
    return true
  }

  const revoke = async (code: InviteCode) => {
    setBusy(code.id)
    setError('')
    const result = await api.delete<{ ok: true }>(
      `/api/admin/invites/codes/${encodeURIComponent(code.id)}`,
    )
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setWaves(
      (current) =>
        current?.map((wave) => ({
          ...wave,
          codes: wave.codes.map((entry) =>
            entry.id === code.id
              ? { ...entry, revokedAt: new Date().toISOString() }
              : entry,
          ),
        })) ?? null,
    )
  }

  const copy = (code: string) => {
    void navigator.clipboard.writeText(code).then(
      () => {
        setCopied(true)
        window.setTimeout(() => setCopied(false), 1600)
      },
      () => {},
    )
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-2">
        <Users className="h-3.5 w-3.5 text-white/55" />
        <h2 className="font-display text-[11px] tracking-[0.2em] text-white/80">
          INVITE WAVES
        </h2>
        {busy === 'load' && <Loader2 className="h-3.5 w-3.5 animate-spin text-white/40" />}
      </div>

      <p className="max-w-2xl font-data text-[10px] leading-relaxed text-white/55">
        A gated wave turns on the code requirement for signup; with no gated wave
        anyone can claim a handle. Codes are stored hashed -- the plaintext is
        shown once, right after creation.
      </p>

      {error && <FormError message={error} />}

      <div className="cut-sm slab space-y-3 p-3">
        <Field label="NEW WAVE" hint="e.g. devcon-bangkok">
          <TextInput
            value={waveName}
            onChange={setWaveName}
            placeholder="wave name"
            maxLength={60}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-pressed={waveGated}
            onClick={() => setWaveGated((current) => !current)}
            className={`cut-sm border px-2.5 py-1.5 font-display text-[10px] tracking-[0.18em] transition ${
              waveGated
                ? 'border-aqua-500/40 bg-aqua-500/10 text-aqua-500'
                : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
            }`}
          >
            {waveGated ? 'GATED' : 'OPEN'}
          </button>
          <span className="font-data text-[10px] text-white/45">
            {waveGated ? 'a code is required to sign up' : 'codes are optional'}
          </span>
          <span className="flex-1" />
          <PrimaryButton
            onClick={() => void createWave()}
            disabled={busy !== null || !waveName.trim()}
          >
            {busy === 'wave' ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            CREATE WAVE
          </PrimaryButton>
        </div>
      </div>

      {issued && (
        <div className="cut-sm border border-banana-500/30 bg-banana-500/[0.04] p-3">
          <p className="font-data text-[10px] leading-relaxed text-banana-500">
            {issued.label ? `Code for ${issued.label}. ` : ''}
            Copy it now -- it is shown once and only its hash is stored.
          </p>
          <button
            type="button"
            onClick={() => copy(issued.code)}
            className="cut-sm mt-2 flex w-full items-center gap-2 border border-white/10 bg-black/30 px-2.5 py-2 text-left transition hover:border-white/25"
          >
            <span className="min-w-0 flex-1 break-all font-data text-[11px] text-white/70">
              {issued.code}
            </span>
            {copied ? (
              <Check className="h-3.5 w-3.5 shrink-0 text-aqua-500" />
            ) : (
              <Copy className="h-3.5 w-3.5 shrink-0 text-white/55" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setIssued(null)}
            className="mt-2 font-display text-[9px] tracking-[0.18em] text-white/55 transition hover:text-white"
          >
            DISMISS
          </button>
        </div>
      )}

      {waves === null ? (
        busy !== 'load' && <p className="font-data text-[11px] text-white/40">Loading…</p>
      ) : waves.length === 0 ? (
        <p className="font-data text-[11px] text-white/40">
          No waves yet. Create one, then issue codes inside it.
        </p>
      ) : (
        <ul className="space-y-3">
          {waves.map((wave) => (
            <WaveCard
              key={wave.id}
              wave={wave}
              busy={busy}
              onIssue={(input) => issueCode(wave.id, input)}
              onRevoke={(code) => void revoke(code)}
            />
          ))}
        </ul>
      )}
    </div>
  )
}

/** One wave, its codes and the small form that adds another. Local state so a
 *  half-typed code in one wave is not disturbed by a refresh of another. */
function WaveCard({
  wave,
  busy,
  onIssue,
  onRevoke,
}: {
  wave: InviteWave
  busy: string | null
  onIssue: (input: { label: string; maxUses: number; expiresAt: string | null }) => Promise<boolean>
  onRevoke: (code: InviteCode) => void
}) {
  const [label, setLabel] = useState('')
  const [seats, setSeats] = useState('1')
  const [expires, setExpires] = useState('')
  const [open, setOpen] = useState(false)

  const seatsNumber = Number(seats)
  const seatsValid = Number.isInteger(seatsNumber) && seatsNumber >= 1 && seatsNumber <= 1000
  const expiryValid = expires === '' || !Number.isNaN(Date.parse(expires))

  const create = async () => {
    const done = await onIssue({
      label: label.trim(),
      maxUses: seatsNumber,
      expiresAt: expires ? new Date(expires).toISOString() : null,
    })
    if (done) {
      setLabel('')
      setSeats('1')
      setExpires('')
      setOpen(false)
    }
  }

  const used = wave.codes.reduce((sum, code) => sum + code.uses, 0)
  const seatsTotal = wave.codes.reduce((sum, code) => sum + code.maxUses, 0)

  return (
    <li className="cut-sm slab p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-display text-[12px] tracking-[0.14em] text-white">
          {wave.name}
        </span>
        <span
          className={`font-display text-[9px] tracking-[0.18em] ${
            wave.gated ? 'text-aqua-500' : 'text-white/35'
          }`}
        >
          {wave.gated ? 'GATED' : 'OPEN'}
        </span>
        <span className="flex-1" />
        <span className="font-data text-[10px] text-white/55">
          {used} / {seatsTotal} seats used · {wave.codes.length} codes
        </span>
        <SecondaryButton
          onClick={() => setOpen((current) => !current)}
          disabled={busy !== null}
          className="!px-2.5 !py-1.5 !text-[9px]"
        >
          <Plus className="h-3 w-3" /> CODE
        </SecondaryButton>
      </div>

      {open && (
        <div className="mt-3 space-y-2 border-t border-white/8 pt-3">
          <div className="grid gap-2 sm:grid-cols-3">
            <Field label="LABEL" hint="optional">
              <TextInput
                value={label}
                onChange={setLabel}
                placeholder="devcon booth"
                maxLength={60}
              />
            </Field>
            <Field label="SEATS" error={seatsValid ? undefined : '1–1000'}>
              <TextInput value={seats} onChange={setSeats} inputMode="numeric" maxLength={4} />
            </Field>
            <Field label="EXPIRES" hint="YYYY-MM-DD" error={expiryValid ? undefined : 'bad date'}>
              <TextInput value={expires} onChange={setExpires} placeholder="never" maxLength={10} />
            </Field>
          </div>
          <PrimaryButton
            onClick={() => void create()}
            disabled={busy !== null || !seatsValid || !expiryValid}
          >
            {busy === wave.id ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Plus className="h-3.5 w-3.5" />
            )}
            ISSUE CODE
          </PrimaryButton>
        </div>
      )}

      {wave.codes.length > 0 && (
        <ul className="mt-3 divide-y divide-white/8 border-t border-white/8">
          {wave.codes.map((code) => {
            const state = codeState(code)
            return (
              <li key={code.id} className="flex flex-wrap items-center gap-2 py-2">
                <span className="min-w-0 flex-1 truncate font-data text-[11px] text-white/70">
                  {code.label || 'unlabelled'}
                </span>
                <span className="font-data text-[10px] text-white/55">
                  {code.uses} / {code.maxUses}
                </span>
                <span className="font-data text-[10px] text-white/35">
                  {code.expiresAt ? `expires ${day(code.expiresAt)}` : 'no expiry'}
                </span>
                <span className={`font-display text-[9px] tracking-[0.18em] ${state.tone}`}>
                  {state.label}
                </span>
                {!code.revokedAt && (
                  <button
                    type="button"
                    onClick={() => onRevoke(code)}
                    disabled={busy !== null}
                    className="cut-sm flex items-center gap-1 border border-pink-500/30 px-2 py-1 font-display text-[9px] tracking-[0.14em] text-pink-500 transition enabled:hover:bg-pink-500/10 disabled:opacity-40"
                  >
                    {busy === code.id ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <Trash2 className="h-3 w-3" />
                    )}
                    REVOKE
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

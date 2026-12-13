// Identity fields, shared by onboarding and the editor so the two can never
// disagree about what a profile is made of.

import { useState } from 'react'
import { MarkIcon, Pencil, Pin, Plus, X } from '../icons'
import { COMMS, commMark } from '../../lib/comms'
import { MAX_PINNED_COMMS } from '../../lib/validation/profile'
import type { IdentityDraft } from './draft'
import { Field, TextArea, TextInput } from './controls'

const PRESET_LABELS = new Set(COMMS.map((spec) => spec.label))

export function IdentityForm({
  draft,
  onChange,
  errors,
  kindLabel,
}: {
  draft: IdentityDraft
  onChange: (draft: IdentityDraft) => void
  errors: Record<string, string>
  /** 'you' or 'this org' — the copy differs, the fields do not. */
  kindLabel: string
}) {
  // The rows are the whole list by default — fill or skip. Custom mode is for
  // the two things that list cannot express: dropping a network you never want
  // to see again, and adding one giftro has never heard of.
  const [custom, setCustom] = useState(false)

  const set = <K extends keyof IdentityDraft>(key: K, value: IdentityDraft[K]) =>
    onChange({ ...draft, [key]: value })

  const setComm = (index: number, patch: { label?: string; handle?: string }) => {
    set(
      'comms',
      draft.comms.map((comm, i) => (i === index ? { ...comm, ...patch } : comm)),
    )
  }

  const removeComm = (index: number) =>
    set(
      'comms',
      draft.comms.filter((_, i) => i !== index),
    )

  const addComm = () => set('comms', [...draft.comms, { label: '', handle: '', tone: 'lavender' }])

  const filled = draft.comms.filter((comm) => comm.handle.trim()).length
  const pinned = draft.comms.filter((comm) => comm.pinned && comm.handle.trim()).length

  const togglePin = (index: number) =>
    set(
      'comms',
      draft.comms.map((comm, i) => (i === index ? { ...comm, pinned: !comm.pinned } : comm)),
    )

  return (
    <div className="space-y-5">
      <Field label="DISPLAY NAME" error={errors.displayName}>
        <TextInput
          value={draft.displayName}
          onChange={(value) => set('displayName', value)}
          placeholder="NIRAJ KAMDAR"
          maxLength={80}
        />
      </Field>

      <Field
        label="TITLE"
        hint="optional"
        error={errors.title}
      >
        <TextInput
          value={draft.title}
          onChange={(value) => set('title', value)}
          placeholder="BUILDER"
          maxLength={48}
        />
      </Field>

      <Field label="BIO" hint={`optional · ${draft.bio.length}/280`} error={errors.bio}>
        <TextArea
          value={draft.bio}
          onChange={(value) => set('bio', value)}
          placeholder={`One line on what ${kindLabel} actually does.`}
          maxLength={280}
          rows={3}
        />
      </Field>

      <Field
        label="ON GIFTRO SINCE"
        hint="shows as a month"
        error={errors.joinedOn}
      >
        <input
          type="date"
          value={draft.joinedOn}
          onChange={(event) => set('joinedOn', event.target.value)}
          className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white transition focus:border-lavender-500"
        />
      </Field>

      <div>
        <div className="mb-1.5 flex items-baseline gap-2 font-display text-[10px] tracking-[0.2em] text-white/55">
          COMMS
          <span className="font-data tracking-normal text-white/55">
            {filled} filled · {pinned}/{MAX_PINNED_COMMS} on your card
          </span>
          <span className="flex-1" />
          <button
            type="button"
            onClick={() => setCustom(!custom)}
            aria-pressed={custom}
            title={custom ? 'Done customising' : 'Add or remove networks'}
            className={`cut-sm flex items-center gap-1 border px-1.5 py-1 tracking-[0.14em] transition ${
              custom
                ? 'border-lavender-500/45 bg-lavender-500/12 text-lavender-500'
                : 'border-white/10 bg-black/30 text-white/55 hover:text-white/75'
            }`}
          >
            <Pencil className="h-2.5 w-2.5" />
            {custom ? 'DONE' : 'CUSTOM'}
          </button>
        </div>

        {errors.comms && <p className="mb-2 font-data text-[10px] text-pink-500">{errors.comms}</p>}

        {/* Every network is a row from the start. Leaving one blank is the way
            you say no to it, so the default view has nothing to add or remove. */}
        <div className="space-y-1.5">
          {draft.comms.map((comm, index) => {
            const preset = COMMS.find((entry) => entry.label === comm.label)
            const active = comm.handle.trim().length > 0
            const named = PRESET_LABELS.has(comm.label)
            return (
              <div key={`${comm.label}-${index}`} className="flex items-center gap-2">
                {custom && !named ? (
                  <input
                    value={comm.label}
                    onChange={(event) =>
                      setComm(index, { label: event.target.value.toUpperCase() })
                    }
                    placeholder="NETWORK"
                    maxLength={24}
                    className="cut-sm w-28 shrink-0 border border-lavender-500/30 bg-black/40 px-2 py-2 font-display text-[9px] tracking-[0.14em] text-white transition focus:border-lavender-500"
                  />
                ) : (
                  <span
                    className={`cut-sm flex w-28 shrink-0 items-center gap-1.5 border px-2 py-2 transition ${
                      active
                        ? 'border-aqua-500/30 bg-aqua-500/5'
                        : 'border-white/10 bg-black/30'
                    }`}
                  >
                    <MarkIcon
                      mark={commMark(comm)}
                      className={`h-3.5 w-3.5 transition ${active ? 'text-aqua-500' : 'text-white/55'}`}
                    />
                    <span
                      className={`truncate font-display text-[9px] tracking-[0.14em] transition ${
                        active ? 'text-white/80' : 'text-white/55'
                      }`}
                    >
                      {comm.label}
                    </span>
                  </span>
                )}
                <TextInput
                  value={comm.handle}
                  onChange={(value) => setComm(index, { handle: value })}
                  placeholder={preset?.placeholder ?? 'handle'}
                  maxLength={120}
                />
                {/* The sheet shows every comm; the card has room for a few, so
                    the pin is where you say which few. It appears once there is
                    a handle to pin, and goes flat at the cap rather than
                    silently dropping the sixth one at draw time. */}
                {!active ? (
                  // Holds the column open, so filling a row does not shorten
                  // its input and leave the rail with a ragged edge.
                  <span className="w-[26px] shrink-0" aria-hidden />
                ) : (
                  <button
                    type="button"
                    onClick={() => togglePin(index)}
                    aria-pressed={Boolean(comm.pinned)}
                    disabled={!comm.pinned && pinned >= MAX_PINNED_COMMS}
                    title={
                      comm.pinned
                        ? `Remove ${comm.label} from your ID card`
                        : pinned >= MAX_PINNED_COMMS
                          ? `Your ID card holds ${MAX_PINNED_COMMS} — unpin one first`
                          : `Show ${comm.label} on your ID card`
                    }
                    className={`cut-sm flex h-11 w-11 shrink-0 items-center justify-center border transition ${
                      comm.pinned
                        ? 'border-banana-500/45 bg-banana-500/12 text-banana-500'
                        : 'border-white/10 bg-black/30 text-white/55 enabled:hover:text-white/70 disabled:opacity-30'
                    }`}
                  >
                    <Pin className="h-3 w-3" />
                  </button>
                )}
                {custom && (
                  <button
                    type="button"
                    onClick={() => removeComm(index)}
                    title={`Remove ${comm.label || 'this row'}`}
                    className="flex h-11 w-11 shrink-0 items-center justify-center text-white/55 transition hover:text-pink-500"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            )
          })}
        </div>

        {custom && (
          <button
            type="button"
            onClick={addComm}
            className="cut-sm mt-1.5 flex items-center gap-1.5 border border-lavender-500/35 bg-lavender-500/8 px-2.5 py-1.5 font-display text-[9px] tracking-[0.18em] text-lavender-500 transition hover:bg-lavender-500/15"
          >
            <Plus className="h-3 w-3" /> ADD NETWORK
          </button>
        )}
      </div>
    </div>
  )
}

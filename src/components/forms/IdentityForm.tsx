// Identity fields, shared by onboarding and the editor so the two can never
// disagree about what a profile is made of.

import { Plus, X } from 'lucide-react'
import { COMM_PRESETS } from '../../lib/sheet/view'
import { MAX_COMMS } from '../../lib/validation/profile'
import type { IdentityDraft } from './draft'
import { Icon } from '../sheet/ui'
import { Field, TextArea, TextInput } from './controls'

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
  const set = <K extends keyof IdentityDraft>(key: K, value: IdentityDraft[K]) =>
    onChange({ ...draft, [key]: value })

  const used = new Set(draft.comms.map((comm) => comm.label))
  const available = COMM_PRESETS.filter((preset) => !used.has(preset.label))

  const addComm = (label: string) => {
    const preset = COMM_PRESETS.find((entry) => entry.label === label)
    if (!preset || draft.comms.length >= MAX_COMMS) return
    set('comms', [
      ...draft.comms,
      { label: preset.label, handle: '', icon: preset.icon, tone: preset.tone },
    ])
  }

  const setComm = (index: number, handle: string) => {
    set(
      'comms',
      draft.comms.map((comm, i) => (i === index ? { ...comm, handle } : comm)),
    )
  }

  const removeComm = (index: number) =>
    set('comms', draft.comms.filter((_, i) => i !== index))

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
          className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white outline-none transition focus:border-lavender-500"
        />
      </Field>

      <div>
        <div className="mb-1.5 flex items-baseline gap-2 font-display text-[10px] tracking-[0.2em] text-white/55">
          COMMS
          <span className="font-data tracking-normal text-white/30">
            {draft.comms.length}/{MAX_COMMS} · the links on your sheet
          </span>
        </div>

        {errors.comms && <p className="mb-2 font-data text-[10px] text-pink-500">{errors.comms}</p>}

        <div className="space-y-1.5">
          {draft.comms.map((comm, index) => {
            const preset = COMM_PRESETS.find((entry) => entry.label === comm.label)
            return (
              <div key={`${comm.label}-${index}`} className="flex items-center gap-2">
                <span className="cut-sm flex w-28 shrink-0 items-center gap-1.5 border border-white/10 bg-black/30 px-2 py-2">
                  <Icon name={comm.icon ?? ''} className="h-3.5 w-3.5 text-white/50" />
                  <span className="truncate font-display text-[9px] tracking-[0.14em] text-white/60">
                    {comm.label}
                  </span>
                </span>
                <TextInput
                  value={comm.handle}
                  onChange={(value) => setComm(index, value)}
                  placeholder={preset?.placeholder ?? 'handle'}
                  maxLength={120}
                />
                <button
                  type="button"
                  onClick={() => removeComm(index)}
                  aria-label={`Remove ${comm.label}`}
                  className="cut-sm shrink-0 border border-white/10 bg-black/30 p-2 text-white/35 transition hover:border-pink-500/40 hover:text-pink-500"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )
          })}
        </div>

        {draft.comms.length === 0 && (
          <p className="font-data text-[10px] text-white/35">
            No links yet. Add the ones people should actually use.
          </p>
        )}

        {available.length > 0 && draft.comms.length < MAX_COMMS && (
          <div className="mt-2.5 flex flex-wrap gap-1.5">
            {available.map((preset) => (
              <button
                key={preset.label}
                type="button"
                onClick={() => addComm(preset.label)}
                className="cut-sm flex items-center gap-1.5 border border-white/10 bg-black/30 px-2 py-1 font-display text-[9px] tracking-[0.14em] text-white/45 transition hover:border-aqua-500/40 hover:text-aqua-500"
              >
                <Plus className="h-2.5 w-2.5" />
                {preset.label}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

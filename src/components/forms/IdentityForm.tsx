// Identity fields, shared by onboarding and the editor so the two can never
// disagree about what a profile is made of.

import { COMM_PRESETS, commIcon } from '../../lib/sheet/view'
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

  const setComm = (index: number, handle: string) => {
    set(
      'comms',
      draft.comms.map((comm, i) => (i === index ? { ...comm, handle } : comm)),
    )
  }

  const filled = draft.comms.filter((comm) => comm.handle.trim()).length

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
            fill what you use · {filled} on your sheet
          </span>
        </div>

        {errors.comms && <p className="mb-2 font-data text-[10px] text-pink-500">{errors.comms}</p>}

        {/* Every network is a row from the start. Leaving one blank is the way
            you say no to it — nothing to add, nothing to remove. */}
        <div className="space-y-1.5">
          {draft.comms.map((comm, index) => {
            const preset = COMM_PRESETS.find((entry) => entry.label === comm.label)
            const active = comm.handle.trim().length > 0
            return (
              <div key={`${comm.label}-${index}`} className="flex items-center gap-2">
                <span
                  className={`cut-sm flex w-28 shrink-0 items-center gap-1.5 border px-2 py-2 transition ${
                    active
                      ? 'border-aqua-500/30 bg-aqua-500/5'
                      : 'border-white/10 bg-black/30'
                  }`}
                >
                  <Icon
                    name={commIcon(comm)}
                    className={`h-3.5 w-3.5 transition ${active ? 'text-aqua-500' : 'text-white/35'}`}
                  />
                  <span
                    className={`truncate font-display text-[9px] tracking-[0.14em] transition ${
                      active ? 'text-white/80' : 'text-white/40'
                    }`}
                  >
                    {comm.label}
                  </span>
                </span>
                <TextInput
                  value={comm.handle}
                  onChange={(value) => setComm(index, value)}
                  placeholder={preset?.placeholder ?? 'handle'}
                  maxLength={120}
                />
              </div>
            )
          })}
        </div>
      </div>
    </div>
  )
}

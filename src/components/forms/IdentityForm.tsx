// Identity fields, shared by onboarding and the editor so the two can never
// disagree about what a profile is made of.

import { useState } from 'react'
import { ImagePlus, MarkIcon, Pencil, Pin, Plus, Trash2, X } from '../icons'
import { COMMS, commMark } from '../../lib/comms'
import {
  AVAILABILITY_STATUSES,
  isValidTimezone,
  MAX_PINNED_COMMS,
  MAX_SKILLS,
  normalizeSkill,
  SKILL_GROUPS,
  type AvailabilityStatus,
} from '../../lib/validation/profile'
import type { IdentityDraft } from './draft'
import { Choice, Field, TextArea, TextInput } from './controls'
import { Avatar } from '../sheet/avatar'

const PRESET_LABELS = new Set(COMMS.map((spec) => spec.label))

const AVAILABILITY_LABELS: Record<AvailabilityStatus, string> = {
  OPEN_TO_COLLAB: 'OPEN TO COLLAB',
  OPEN_TO_WORK: 'OPEN TO WORK',
  HIRING: 'HIRING',
  MENTORING: 'MENTORING',
}

/** What the identity form needs to show and upload the portrait. */
export type AvatarUpload = {
  url: string | null
  seed: number
  /** The profile the bytes are stored under. Only an existing profile can upload. */
  handle: string
  onChange: (url: string | null) => void
}

export function IdentityForm({
  draft,
  onChange,
  errors,
  kindLabel,
  avatar,
}: {
  draft: IdentityDraft
  onChange: (draft: IdentityDraft) => void
  errors: Record<string, string>
  /** 'you' or 'this org' — the copy differs, the fields do not. */
  kindLabel: string
  /** Omitted during onboarding: there is no profile to store the bytes against yet. */
  avatar?: AvatarUpload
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

  // X-135: the checks that need no round trip, shown while typing. The server
  // still validates everything on save -- this is the courtesy pass that lets
  // a typo be fixed in place instead of after a failed request. Local overrides
  // the server's message for the same field, because the draft has moved on
  // since that answer.
  const local: Record<string, string> = {}
  const timezone = draft.timezone?.trim() ?? ''
  if (timezone && !isValidTimezone(timezone)) {
    local.timezone = 'Not a timezone the browser knows. Use an IANA name like Asia/Kolkata.'
  }
  if (draft.joinedOn) {
    const today = new Date().toISOString().slice(0, 10)
    if (draft.joinedOn > today) local.joinedOn = 'That date is in the future.'
  }
  const shown = { ...errors, ...local }

  const togglePin = (index: number) =>
    set(
      'comms',
      draft.comms.map((comm, i) => (i === index ? { ...comm, pinned: !comm.pinned } : comm)),
    )

  return (
    <div className="space-y-5">
      {avatar && <AvatarField avatar={avatar} />}

      <Field label="DISPLAY NAME" error={shown.displayName}>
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
        error={shown.title}
      >
        <TextInput
          value={draft.title}
          onChange={(value) => set('title', value)}
          placeholder="BUILDER"
          maxLength={48}
        />
      </Field>

      <Field label="BIO" hint={`optional · ${draft.bio.length}/280`} error={shown.bio}>
        <TextArea
          value={draft.bio}
          onChange={(value) => set('bio', value)}
          placeholder={`One line on what ${kindLabel} actually does.`}
          maxLength={280}
          rows={3}
        />
      </Field>

      {/* F-014, F-015: all optional, all short, and none of them ever required
          to save -- a sheet is complete without them. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="PRONOUNS" hint="optional" error={shown.pronouns}>
          <TextInput
            value={draft.pronouns ?? ''}
            onChange={(value) => set('pronouns', value)}
            placeholder="they/them"
            maxLength={32}
          />
        </Field>
        <Field label="LOCATION" hint="optional" error={shown.location}>
          <TextInput
            value={draft.location ?? ''}
            onChange={(value) => set('location', value)}
            placeholder="Bengaluru, IN"
            maxLength={64}
          />
        </Field>
      </div>

      <Field
        label="TIMEZONE"
        hint="optional · IANA name, e.g. Asia/Kolkata"
        error={shown.timezone}
      >
        <TextInput
          value={draft.timezone ?? ''}
          onChange={(value) => set('timezone', value)}
          placeholder="Asia/Kolkata"
          maxLength={64}
        />
      </Field>

      <Field label="AVAILABILITY" hint="optional · shown as a chip">
        <Choice
          options={[
            { value: '', label: 'NOT SAYING' },
            ...AVAILABILITY_STATUSES.map((value) => ({
              value,
              label: AVAILABILITY_LABELS[value],
            })),
          ]}
          value={draft.availability ?? ''}
          onChange={(value) => set('availability', value as AvailabilityStatus | '')}
          columns={3}
        />
      </Field>

      <SkillField
        skills={draft.skills}
        onChange={(skills) => set('skills', skills)}
        error={shown.skills}
      />

      <Field
        label="ON GIFTRO SINCE"
        hint="shows as a month"
        error={shown.joinedOn}
      >
        <input
          type="date"
          value={draft.joinedOn}
          onChange={(event) => set('joinedOn', event.target.value)}
          aria-label="On Giftro since"
          aria-invalid={Boolean(shown.joinedOn) || undefined}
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

        {shown.comms && <p className="mb-2 font-data text-[10px] text-pink-500">{shown.comms}</p>}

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
                    aria-label={`Network name for row ${index + 1}`}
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
                  ariaLabel={`${comm.label || 'Network'} handle`}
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
                    aria-label={
                      comm.pinned
                        ? `Remove ${comm.label} from your ID card`
                        : pinned >= MAX_PINNED_COMMS
                          ? `Your ID card holds ${MAX_PINNED_COMMS} — unpin one first`
                          : `Show ${comm.label} on your ID card`
                    }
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
                    aria-label={`Remove ${comm.label || 'this row'}`}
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

/**
 * Skills: chips from the curated taxonomy plus anything typed, capped at
 * MAX_SKILLS. Selected chips are the draft; the taxonomy below is a shortcut,
 * not a whitelist, and a skill already selected is not offered twice.
 */
function SkillField({
  skills,
  onChange,
  error,
}: {
  skills: string[]
  onChange: (skills: string[]) => void
  error?: string
}) {
  const [custom, setCustom] = useState('')
  const selected = new Set(skills.map((skill) => skill.toLowerCase()))
  const full = skills.length >= MAX_SKILLS

  const toggle = (skill: string) => {
    const key = skill.toLowerCase()
    if (selected.has(key)) {
      onChange(skills.filter((entry) => entry.toLowerCase() !== key))
      return
    }
    if (!full) onChange([...skills, skill])
  }

  const addCustom = () => {
    const skill = normalizeSkill(custom)
    setCustom('')
    if (!skill || full || selected.has(skill.toLowerCase())) return
    onChange([...skills, skill])
  }

  return (
    <div>
      <div className="mb-1.5 flex items-baseline gap-2 font-display text-[10px] tracking-[0.2em] text-white/55">
        SKILLS
        <span className="font-data tracking-normal text-white/55">
          {skills.length}/{MAX_SKILLS} · what you know
        </span>
      </div>

      {error && <p className="mb-2 font-data text-[10px] text-pink-500">{error}</p>}

      {skills.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {skills.map((skill) => (
            <span
              key={skill}
              className="cut-sm inline-flex items-center gap-1 border border-aqua-500/40 bg-aqua-500/10 py-1 pr-1 pl-2 font-data text-[10px] text-aqua-500"
            >
              {skill}
              <button
                type="button"
                onClick={() => toggle(skill)}
                aria-label={`Remove ${skill}`}
                className="flex h-5 w-5 items-center justify-center text-aqua-500/70 transition hover:text-white"
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </span>
          ))}
        </div>
      )}

      <div className="thin-scroll max-h-44 overflow-y-auto border border-white/10 bg-black/25 p-2">
        {SKILL_GROUPS.map((group) => (
          <div key={group.label} className="mb-2 last:mb-0">
            <div className="mb-1 font-data text-[8px] tracking-[0.2em] text-white/45">
              {group.label}
            </div>
            <div className="flex flex-wrap gap-1">
              {group.skills.map((skill) => {
                const active = selected.has(skill.toLowerCase())
                return (
                  <button
                    key={skill}
                    type="button"
                    onClick={() => toggle(skill)}
                    disabled={!active && full}
                    aria-pressed={active}
                    className={`cut-sm min-h-7 border px-1.5 font-data text-[10px] transition disabled:opacity-30 ${
                      active
                        ? 'border-aqua-500/45 bg-aqua-500/12 text-aqua-500'
                        : 'border-white/10 text-white/55 hover:border-white/25 hover:text-white/80'
                    }`}
                  >
                    {active ? '− ' : '+ '}
                    {skill}
                  </button>
                )
              })}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-1.5 flex gap-1.5">
        <input
          value={custom}
          onChange={(event) => setCustom(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addCustom()
            }
          }}
          placeholder="or type your own"
          maxLength={24}
          disabled={full}
          aria-label="Add a skill"
          className="cut-sm min-h-9 min-w-0 flex-1 border border-white/12 bg-black/40 px-2 font-data text-[11px] text-white transition placeholder:text-white/55 focus:border-lavender-500 disabled:opacity-40"
        />
        <button
          type="button"
          onClick={addCustom}
          disabled={full || custom.trim().length === 0}
          className="cut-sm inline-flex min-h-9 items-center gap-1 border border-lavender-500/35 bg-lavender-500/8 px-2 font-display text-[9px] tracking-[0.16em] text-lavender-500 transition enabled:hover:bg-lavender-500/15 disabled:opacity-30"
        >
          <Plus className="h-3 w-3" /> ADD
        </button>
      </div>
    </div>
  )
}

/**
 * The portrait: a preview, an upload, and a way back to the seeded glyph.
 *
 * The bytes go through the same owner-gated upload endpoint the banner uses,
 * with `kind=avatar`; this only decides which file and what to do with the URL
 * it returns. Nothing is persisted here — the editor holds it in the appearance
 * draft and its SAVE writes the column, so cancelling the tab leaves the old
 * portrait alone.
 */
function AvatarField({ avatar }: { avatar: AvatarUpload }) {
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    // Cleared immediately so choosing the same file twice still fires.
    event.target.value = ''
    if (!file) return

    setUploading(true)
    setError('')

    try {
      const body = new FormData()
      body.set('handle', avatar.handle)
      body.set('kind', 'avatar')
      body.set('file', file)

      const response = await fetch('/api/upload', {
        method: 'POST',
        body,
        credentials: 'same-origin',
      })
      const payload = (await response.json().catch(() => null)) as {
        url?: string
        error?: { message?: string }
      } | null

      if (!response.ok || !payload?.url) {
        throw new Error(payload?.error?.message ?? 'Upload failed. Try a smaller image.')
      }
      avatar.onChange(payload.url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed.')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="flex items-center gap-3">
      <Avatar seed={avatar.seed} level={0} pct={0} size="h-20 w-20" label={null} src={avatar.url} />

      <div className="min-w-0 flex-1">
        <div className="mb-1 font-display text-[10px] tracking-[0.2em] text-white/55">
          PORTRAIT
          <span className="ml-2 font-data tracking-normal text-white/55">optional</span>
        </div>
        <p className="font-data text-[10px] leading-relaxed text-white/55">
          PNG, JPG, GIF or WEBP up to 2 MB. Without one, the sheet draws a glyph from
          your handle.
        </p>

        <div className="mt-2 flex flex-wrap items-center gap-2">
          <label
            className={`cut-sm flex min-h-11 items-center gap-1.5 border px-3 font-display text-[9px] tracking-[0.18em] transition ${
              uploading
                ? 'cursor-wait border-white/10 bg-black/30 text-white/40'
                : 'cursor-pointer border-lavender-500/35 bg-lavender-500/8 text-lavender-500 hover:bg-lavender-500/15'
            }`}
          >
            <ImagePlus className="h-3 w-3" />
            {uploading ? 'UPLOADING…' : avatar.url ? 'REPLACE' : 'UPLOAD'}
            <input
              type="file"
              accept="image/gif,image/png,image/jpeg,image/webp"
              onChange={upload}
              disabled={uploading}
              className="sr-only"
            />
          </label>

          {avatar.url && (
            <button
              type="button"
              onClick={() => avatar.onChange(null)}
              disabled={uploading}
              className="cut-sm flex min-h-11 items-center gap-1.5 border border-white/10 bg-black/30 px-3 font-display text-[9px] tracking-[0.18em] text-white/55 transition hover:text-pink-500 disabled:opacity-40"
            >
              <Trash2 className="h-3 w-3" /> REMOVE
            </button>
          )}
        </div>

        {error && <p className="mt-1.5 font-data text-[10px] text-pink-500">{error}</p>}
      </div>
    </div>
  )
}

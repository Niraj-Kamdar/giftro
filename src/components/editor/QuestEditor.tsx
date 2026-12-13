// Quest CRUD. Each quest saves on its own — one long form with a single save
// button would mean a typo in quest six loses the edit to quest one.

import { useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  Loader2,
  Pin,
  PinOff,
  Plus,
  Save,
  Trash2,
  X,
} from '../icons'
import { api } from '../../lib/api/client'
import type { Quest } from '../../lib/db/quest'
import { questXp, statusLabel } from '../../lib/sheet/view'
import {
  MAX_QUEST_TAGS,
  MAX_STACK_ITEMS,
  QUEST_STATUSES,
  QUEST_TYPES,
  type QuestStatus,
  type QuestType,
} from '../../lib/validation/quest'
import {
  Choice,
  Field,
  FormError,
  PrimaryButton,
  SecondaryButton,
  TextArea,
  TextInput,
} from '../forms/controls'
import { PINNED_LIMIT } from '../../lib/sheet/view'

type Draft = {
  type: QuestType
  status: QuestStatus
  title: string
  blurb: string
  stack: string
  tags: string
  link: string
  datedOn: string
  pinned: boolean
}

const TYPE_OPTIONS = QUEST_TYPES.map((value) => ({ value, label: value }))
const STATUS_OPTIONS = QUEST_STATUSES.map((value) => ({ value, label: statusLabel(value) }))

function toDraft(quest: Quest): Draft {
  return {
    type: quest.type,
    status: quest.status,
    title: quest.title,
    blurb: quest.blurb ?? '',
    // Stack is a JSON array in the column but a comma list is what people
    // actually want to type.
    stack: quest.stack.join(', '),
    tags: (quest.tags ?? []).join(', '),
    link: quest.link ?? '',
    datedOn: quest.datedOn ?? '',
    pinned: quest.pinned,
  }
}

function emptyDraft(): Draft {
  return {
    type: 'PROJECT',
    status: 'SHIPPED',
    title: '',
    blurb: '',
    stack: '',
    tags: '',
    link: '',
    datedOn: '',
    pinned: true,
  }
}

function toBody(draft: Draft) {
  return {
    type: draft.type,
    status: draft.status,
    title: draft.title.trim(),
    blurb: draft.blurb.trim() || null,
    stack: draft.stack
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, MAX_STACK_ITEMS),
    tags: draft.tags
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
      .slice(0, MAX_QUEST_TAGS),
    link: draft.link.trim() || null,
    datedOn: draft.datedOn || null,
    pinned: draft.pinned,
  }
}

export function QuestEditor({
  handle,
  quests,
  onQuestsChange,
}: {
  handle: string
  quests: Quest[]
  onQuestsChange: (quests: Quest[]) => void
}) {
  const [openId, setOpenId] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')
  // Deleting a quest cannot be undone, so it takes two clicks. Done inline
  // rather than with confirm(), which blocks the page on a browser modal.
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null)

  const pinnedCount = quests.filter((quest) => quest.pinned).length

  const create = async (draft: Draft) => {
    setBusy('new')
    setError('')
    const result = await api.post<Quest>(
      `/api/profile/${encodeURIComponent(handle)}/quests`,
      toBody(draft),
    )
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return false
    }
    onQuestsChange([...quests, result.value])
    setAdding(false)
    return true
  }

  const save = async (id: string, draft: Draft) => {
    setBusy(id)
    setError('')
    const result = await api.patch<Quest>(`/api/quest/${id}`, toBody(draft))
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return false
    }
    onQuestsChange(quests.map((quest) => (quest.id === id ? result.value : quest)))
    setOpenId(null)
    return true
  }

  const remove = async (id: string) => {
    if (confirmingDelete !== id) {
      setConfirmingDelete(id)
      return
    }

    setConfirmingDelete(null)
    setBusy(id)
    setError('')
    const result = await api.delete(`/api/quest/${id}`)
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onQuestsChange(quests.filter((quest) => quest.id !== id))
  }

  const togglePin = async (quest: Quest) => {
    setBusy(quest.id)
    setError('')
    const result = await api.patch<Quest>(`/api/quest/${quest.id}`, { pinned: !quest.pinned })
    setBusy(null)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onQuestsChange(quests.map((entry) => (entry.id === quest.id ? result.value : entry)))
  }

  /**
   * Reorder by rewriting `sort` to the new positions. Only the rows that
   * actually moved are sent — the list is read back ordered by `sort`, so
   * assigning every position keeps it stable even if the old values collided
   * (they all default to 0).
   */
  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= quests.length) return

    const reordered = [...quests]
    const [moved] = reordered.splice(index, 1)
    reordered.splice(target, 0, moved)

    const changed = reordered
      .map((quest, position) => ({ quest, position }))
      .filter(({ quest, position }) => quest.sort !== position)

    // Optimistic: the order is already correct locally, and a failed PATCH
    // only means the next load reverts it.
    onQuestsChange(reordered.map((quest, position) => ({ ...quest, sort: position })))
    setBusy(moved.id)
    setError('')

    for (const { quest, position } of changed) {
      const result = await api.patch<Quest>(`/api/quest/${quest.id}`, { sort: position })
      if (!result.ok) {
        setError(result.error.message)
        break
      }
    }
    setBusy(null)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-data text-[11px] text-white/55">
          {quests.length} quest{quests.length === 1 ? '' : 's'} · {pinnedCount} pinned
          {pinnedCount > PINNED_LIMIT && (
            <span className="text-banana-500">
              {' '}
              · only the first {PINNED_LIMIT} show on your giftro
            </span>
          )}
        </p>
        {!adding && (
          <SecondaryButton onClick={() => setAdding(true)}>
            <Plus className="h-3.5 w-3.5" /> ADD QUEST
          </SecondaryButton>
        )}
      </div>

      {error && <FormError message={error} />}

      {adding && (
        <div className="slab cut-sm p-4">
          <QuestForm
            initial={emptyDraft()}
            busy={busy === 'new'}
            submitLabel="ADD QUEST"
            onSubmit={create}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {quests.length === 0 && !adding && (
        <div className="slab cut-sm px-4 py-10 text-center">
          <p className="font-data text-[11px] text-white/55">
            No quests yet. A quest is something you made and chose to show off.
          </p>
        </div>
      )}

      <ul className="space-y-1.5">
        {quests.map((quest, index) => (
          <li key={quest.id} className="slab cut-sm overflow-hidden">
            <div className="flex items-center gap-2 p-3">
              <div className="flex shrink-0 flex-col">
                <button
                  type="button"
                  onClick={() => move(index, -1)}
                  disabled={index === 0 || busy !== null}
                  aria-label="Move up"
                  className="flex h-11 w-11 items-center justify-center text-white/55 transition hover:text-white disabled:opacity-20"
                >
                  <ChevronUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => move(index, 1)}
                  disabled={index === quests.length - 1 || busy !== null}
                  aria-label="Move down"
                  className="flex h-11 w-11 items-center justify-center text-white/55 transition hover:text-white disabled:opacity-20"
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setOpenId(openId === quest.id ? null : quest.id)}
                className="min-w-0 flex-1 text-left"
              >
                <span className="block truncate font-display text-[13px] tracking-[0.1em] text-white">
                  {quest.title}
                </span>
                <span className="font-data text-[9px] tracking-widest text-white/55">
                  {quest.type} · {statusLabel(quest.status)} · +{questXp(quest)} AURA
                </span>
              </button>

              <button
                type="button"
                onClick={() => togglePin(quest)}
                disabled={busy !== null}
                title={quest.pinned ? 'Unpin from giftro' : 'Pin to giftro'}
                aria-label={quest.pinned ? 'Unpin from giftro' : 'Pin to giftro'}
                className={`flex h-11 w-11 shrink-0 items-center justify-center transition ${
                  quest.pinned ? 'text-aqua-500' : 'text-white/55 hover:text-white/60'
                }`}
              >
                {quest.pinned ? <Pin className="h-3.5 w-3.5" /> : <PinOff className="h-3.5 w-3.5" />}
              </button>

              {confirmingDelete === quest.id ? (
                <span className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => remove(quest.id)}
                    disabled={busy !== null}
                    className="cut-sm border border-pink-500/45 bg-pink-500/12 px-2 py-1 font-display text-[9px] tracking-[0.16em] text-pink-500"
                  >
                    DELETE
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(null)}
                    aria-label="Keep quest"
                    className="flex h-11 w-11 items-center justify-center text-white/55 transition hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => remove(quest.id)}
                  disabled={busy !== null}
                  aria-label={`Delete ${quest.title}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center text-white/55 transition hover:text-pink-500"
                >
                  {busy === quest.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              )}
            </div>

            {openId === quest.id && (
              <div className="border-t border-white/8 p-4">
                <QuestForm
                  initial={toDraft(quest)}
                  busy={busy === quest.id}
                  submitLabel="SAVE"
                  onSubmit={(draft) => save(quest.id, draft)}
                  onCancel={() => setOpenId(null)}
                />
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

function QuestForm({
  initial,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Draft
  busy: boolean
  submitLabel: string
  onSubmit: (draft: Draft) => Promise<boolean>
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<Draft>(initial)
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))

  return (
    <div className="space-y-4">
      <Field label="TITLE">
        <TextInput
          value={draft.title}
          onChange={(value) => set('title', value)}
          placeholder="GIFTRO"
          maxLength={120}
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="TYPE" hint={draft.type === 'PROJECT' ? '+500 AURA' : '+300 AURA'}>
          <Choice options={TYPE_OPTIONS} value={draft.type} onChange={(value) => set('type', value)} />
        </Field>
        <Field label="STATUS">
          <Choice
            options={STATUS_OPTIONS}
            value={draft.status}
            onChange={(value) => set('status', value)}
          />
        </Field>
      </div>

      <Field label="BLURB" hint="optional">
        <TextArea
          value={draft.blurb}
          onChange={(value) => set('blurb', value)}
          placeholder="One line on what it is."
          maxLength={280}
          rows={2}
        />
      </Field>

      <Field label="STACK" hint={`comma separated · max ${MAX_STACK_ITEMS}`}>
        <TextInput
          value={draft.stack}
          onChange={(value) => set('stack', value)}
          placeholder="React, Canvas, gif.js"
        />
      </Field>

      <Field label="TAGS" hint={`skills this touched · max ${MAX_QUEST_TAGS}`}>
        <TextInput
          value={draft.tags}
          onChange={(value) => set('tags', value)}
          placeholder="Solana, DevRel"
        />
      </Field>

      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="LINK" hint="optional">
          <TextInput
            value={draft.link}
            onChange={(value) => set('link', value)}
            placeholder="github.com/you/thing"
            maxLength={512}
          />
        </Field>
        <Field
          label="DATE"
          hint={
            draft.datedOn === '' && draft.status === 'IN_PROGRESS' ? 'blank = in flight' : 'optional'
          }
        >
          <input
            type="date"
            value={draft.datedOn}
            onChange={(event) => set('datedOn', event.target.value)}
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white transition focus:border-lavender-500"
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton
          onClick={() => void onSubmit(draft)}
          disabled={busy || draft.title.trim().length === 0}
        >
          {busy ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> SAVING
            </>
          ) : (
            <>
              <Save className="h-3.5 w-3.5" /> {submitLabel}
            </>
          )}
        </PrimaryButton>
        <SecondaryButton onClick={onCancel} disabled={busy}>
          <X className="h-3.5 w-3.5" /> CANCEL
        </SecondaryButton>
      </div>
    </div>
  )
}

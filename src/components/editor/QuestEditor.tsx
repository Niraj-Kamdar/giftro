// Quest CRUD. Each quest saves on its own — one long form with a single save
// button would mean a typo in quest six loses the edit to quest one.

import { useState } from 'react'
import { useSubmitGuard } from '../../hooks/useSubmitGuard'
import {
  ChevronDown,
  ChevronUp,
  GripVertical,
  Loader2,
  Pin,
  PinOff,
  Plus,
  Save,
  ScrollText,
  Trash2,
  X,
} from '../icons'
import { api } from '../../lib/api/client'
import type { Quest } from '../../lib/db/quest'
import { formatDateTime } from '../../lib/format'
import { questXp, reorderQuests, statusLabel } from '../../lib/sheet/view'
import { isHttpUrl } from '../../lib/validation/url'
import {
  MAX_QUEST_DETAILS,
  MAX_QUEST_TAGS,
  MAX_STACK_ITEMS,
  QUEST_STATUSES,
  QUEST_TYPES,
  QUEST_VISIBILITIES,
  type QuestStatus,
  type QuestType,
  type QuestVisibility,
} from '../../lib/validation/quest'
import {
  Choice,
  Field,
  FormError,
  PrimaryButton,
  SecondaryButton,
  TextArea,
  TextInput,
  Toggle,
} from '../forms/controls'
import { EmptyState } from '../ui/EmptyState'
import { useToast } from '../feedback/toast-context'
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
  visibility: QuestVisibility
  draft: boolean
  /** `datetime-local` value, converted to UTC ISO on save. */
  publishAt: string
  mediaImage: string
  mediaLink: string
  mediaRepo: string
  details: string
}

const TYPE_OPTIONS = QUEST_TYPES.map((value) => ({ value, label: value }))
const STATUS_OPTIONS = QUEST_STATUSES.map((value) => ({ value, label: statusLabel(value) }))
const VISIBILITY_OPTIONS = QUEST_VISIBILITIES.map((value) => ({
  value,
  label: value === 'PUBLIC' ? 'PUBLIC' : 'UNLISTED',
}))

/** UTC ISO → the local `datetime-local` string the input edits. */
function toLocalInput(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

/**
 * A `datetime-local` value → UTC ISO. The browser normally only emits a valid
 * one, but an empty or half-typed value must not throw inside submit, so an
 * unparseable input saves as "no schedule" instead.
 */
function toIsoOrNull(value: string): string | null {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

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
    visibility: quest.visibility ?? 'PUBLIC',
    draft: quest.draft === true,
    publishAt: quest.publishAt ? toLocalInput(quest.publishAt) : '',
    mediaImage: quest.media?.imageUrl ?? '',
    mediaLink: quest.media?.linkUrl ?? '',
    mediaRepo: quest.media?.repo ?? '',
    details: quest.details ?? '',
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
    visibility: 'PUBLIC',
    draft: false,
    publishAt: '',
    mediaImage: '',
    mediaLink: '',
    mediaRepo: '',
    details: '',
  }
}

function toBody(draft: Draft) {
  const image = draft.mediaImage.trim()
  const link = draft.mediaLink.trim()
  const repo = draft.mediaRepo.trim()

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
    visibility: draft.visibility,
    draft: draft.draft,
    // An empty input means "no schedule", not "now".
    publishAt: draft.publishAt ? toIsoOrNull(draft.publishAt) : null,
    media: image || link || repo ? { imageUrl: image || null, linkUrl: link || null, repo: repo || null } : null,
    details: draft.details.trim() || null,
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
  const toast = useToast()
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
    toast('Quest added', 'success')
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
    toast('Quest saved', 'success')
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
    toast('Quest deleted', 'info')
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

  const [dragging, setDragging] = useState<number | null>(null)

  /**
   * Reorder by rewriting `sort` to the new positions. Only the rows that
   * actually moved are sent — the list is read back ordered by `sort`, so
   * assigning every position keeps it stable even if the old values collided
   * (they all default to 0).
   *
   * Optimistic, with a rollback: the order is already correct locally, but a
   * failed PATCH must not leave the screen showing a save that did not happen.
   * The previous list is restored on the first failure; a later reload is still
   * the authority, since the rows before the failure did persist.
   */
  const persistOrder = async (reordered: Quest[], movedId: string) => {
    const previous = quests
    const changed = reordered
      .map((quest, position) => ({ quest, position }))
      .filter(({ quest, position }) => quest.sort !== position)

    onQuestsChange(reordered.map((quest, position) => ({ ...quest, sort: position })))
    setBusy(movedId)
    setError('')

    for (const { quest, position } of changed) {
      const result = await api.patch<Quest>(`/api/quest/${quest.id}`, { sort: position })
      if (!result.ok) {
        setError(result.error.message)
        onQuestsChange(previous)
        break
      }
    }
    setBusy(null)
  }

  const move = (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= quests.length) return
    void persistOrder(reorderQuests(quests, index, target), quests[index].id)
  }

  const dropAt = (index: number) => {
    if (dragging === null) return
    const reordered = reorderQuests(quests, dragging, index)
    const movedId = quests[dragging]?.id ?? ''
    setDragging(null)
    if (dragging === index) return
    void persistOrder(reordered, movedId)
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
            handle={handle}
            initial={emptyDraft()}
            busy={busy === 'new'}
            submitLabel="ADD QUEST"
            onSubmit={create}
            onCancel={() => setAdding(false)}
          />
        </div>
      )}

      {quests.length === 0 && !adding && (
        <div className="slab cut-sm">
          <EmptyState
            icon={ScrollText}
            title="NO QUESTS YET"
            action={{ label: 'ADD QUEST', onClick: () => setAdding(true) }}
          >
            A quest is something you made and chose to show off. The first one is
            usually a project.
          </EmptyState>
        </div>
      )}

      <ul className="space-y-1.5">
        {quests.map((quest, index) => (
          <li
            key={quest.id}
            className={`slab cut-sm overflow-hidden ${
              dragging === index ? 'opacity-50' : ''
            }`}
            onDragOver={(event) => {
              // Only a row drag may drop here, and preventDefault is what
              // makes the row a valid target at all.
              if (dragging !== null) event.preventDefault()
            }}
            onDrop={(event) => {
              event.preventDefault()
              dropAt(index)
            }}
          >
            <div className="flex items-center gap-2 p-3">
              <span
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData('text/plain', String(index))
                  event.dataTransfer.effectAllowed = 'move'
                  setDragging(index)
                }}
                onDragEnd={() => setDragging(null)}
                title="Drag to reorder"
                aria-hidden
                className="flex h-11 w-5 shrink-0 cursor-grab items-center justify-center text-white/55 active:cursor-grabbing"
              >
                <GripVertical className="h-3.5 w-3.5" />
              </span>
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
                aria-expanded={openId === quest.id}
                aria-controls={`quest-form-${quest.id}`}
                className="min-w-0 flex-1 text-start"
              >
                <span className="block truncate font-display text-[13px] tracking-[0.1em] text-white">
                  {quest.title}
                </span>
                <span className="font-data text-[9px] tracking-widest text-white/55">
                  {quest.type} · {statusLabel(quest.status)} · +{questXp(quest)} AURA
                  {quest.draft ? ' · DRAFT' : ''}
                  {!quest.draft && quest.visibility === 'UNLISTED' ? ' · UNLISTED' : ''}
                  {quest.publishAt ? ` · PUBLISH ${quest.publishAt.slice(0, 10)}` : ''}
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
              <div id={`quest-form-${quest.id}`} className="border-t border-white/8 p-4">
                <QuestForm
                  handle={handle}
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
  handle,
  initial,
  busy,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  handle: string
  initial: Draft
  busy: boolean
  submitLabel: string
  onSubmit: (draft: Draft) => Promise<boolean>
  onCancel: () => void
}) {
  const [draft, setDraft] = useState<Draft>(initial)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  // X-135: errors appear once a field has been left, not while it is being
  // typed into for the first time. The server still has the last word on save.
  const [touched, setTouched] = useState<Record<string, boolean>>({})
  const touch = (key: string) => setTouched((current) => ({ ...current, [key]: true }))
  // A double click can arrive before `busy` re-renders the button as disabled.
  const guardSubmit = useSubmitGuard()
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((current) => ({ ...current, [key]: value }))

  const titleError =
    touched.title && draft.title.trim().length === 0 ? 'A quest needs a title.' : undefined

  const linkError = (() => {
    const value = draft.link.trim()
    if (!touched.link || !value) return undefined
    if (/\s/.test(value)) return 'A link cannot contain spaces.'
    const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value)
    if (scheme && !['http', 'https'].includes(scheme[1].toLowerCase())) {
      return 'Only http(s) links are allowed.'
    }
    return undefined
  })()

  const mediaError = (key: 'mediaLink' | 'mediaRepo', value: string) =>
    touched[key] && value.trim() && !isHttpUrl(value.trim())
      ? 'Must be a full https:// URL.'
      : undefined

  const publishTime = draft.publishAt ? formatDateTime(draft.publishAt) : ''
  const publishHint = publishTime
    ? `Publish time ${publishTime} · the sheet shows it once that passes.`
    : ''

  // Same owner-gated endpoint the banner and portrait use; `kind=quest` only
  // changes the R2 key prefix. The URL lands in the media draft and is saved
  // with the rest of the quest.
  const uploadImage = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    setUploading(true)
    setUploadError('')
    try {
      const body = new FormData()
      body.set('handle', handle)
      body.set('kind', 'quest')
      body.set('file', file)
      const response = await fetch('/api/upload', { method: 'POST', body, credentials: 'same-origin' })
      const payload = (await response.json().catch(() => null)) as {
        url?: string
        error?: { message?: string }
      } | null
      if (!response.ok || !payload?.url) {
        throw new Error(payload?.error?.message ?? 'Upload failed. Try a smaller image.')
      }
      set('mediaImage', payload.url)
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : 'Upload failed.')
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="space-y-4">
      <Field label="TITLE" error={titleError}>
        <TextInput
          value={draft.title}
          onChange={(value) => set('title', value)}
          onBlur={() => touch('title')}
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

      {/* F-009, F-011: publication is its own axis. Pinning decides what shows
          first on the sheet; this decides whether the sheet shows it at all. */}
      <div className="cut-sm space-y-3 border border-white/10 bg-black/20 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-display text-[10px] tracking-[0.2em] text-white/55">
            PUBLICATION
          </span>
          <span className="flex-1" />
          <Toggle
            label={draft.draft ? 'DRAFT' : 'PUBLISHED'}
            active={draft.draft}
            accent="banana"
            onClick={() => set('draft', !draft.draft)}
          />
        </div>
        <Field label="VISIBILITY" hint="unlisted stays off the public sheet">
          <Choice
            options={VISIBILITY_OPTIONS}
            value={draft.visibility}
            onChange={(value) => set('visibility', value)}
          />
        </Field>
        <Field
          label="PUBLISH AT"
          hint="optional · the sheet hides it until then, checked at read time"
        >
          <input
            type="datetime-local"
            value={draft.publishAt}
            onChange={(event) => set('publishAt', event.target.value)}
            aria-label="Publish at"
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white transition focus:border-lavender-500"
          />
        </Field>
        {draft.publishAt && !draft.draft && (
          <p className="font-data text-[10px] text-banana-500">{publishHint}</p>
        )}
      </div>

      <Field label="BLURB" hint="optional">
        <TextArea
          value={draft.blurb}
          onChange={(value) => set('blurb', value)}
          placeholder="One line on what it is."
          maxLength={200}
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
        <Field label="LINK" hint="optional" error={linkError}>
          <TextInput
            value={draft.link}
            onChange={(value) => set('link', value)}
            onBlur={() => touch('link')}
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
            aria-label="Quest date"
            className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white transition focus:border-lavender-500"
          />
        </Field>
      </div>

      {/* F-008: the attachments. The image goes through R2 like every other
          upload; the other two are links and are scheme-checked on save. */}
      <div className="cut-sm space-y-3 border border-white/10 bg-black/20 p-3">
        <span className="font-display text-[10px] tracking-[0.2em] text-white/55">
          MEDIA
        </span>

        <div className="flex flex-wrap items-center gap-2">
          <label
            className={`cut-sm flex min-h-11 items-center gap-1.5 border px-3 font-display text-[9px] tracking-[0.18em] transition ${
              uploading
                ? 'cursor-wait border-white/10 bg-black/30 text-white/40'
                : 'cursor-pointer border-lavender-500/35 bg-lavender-500/8 text-lavender-500 hover:bg-lavender-500/15'
            }`}
          >
            <Plus className="h-3 w-3" />
            {uploading ? 'UPLOADING…' : draft.mediaImage ? 'REPLACE IMAGE' : 'UPLOAD IMAGE'}
            <input
              type="file"
              accept="image/gif,image/png,image/jpeg,image/webp"
              onChange={uploadImage}
              disabled={uploading}
              className="sr-only"
            />
          </label>
          {draft.mediaImage && (
            <>
              <img
                src={draft.mediaImage}
                alt=""
                className="cut-sm h-11 max-w-24 border border-white/10 object-cover"
              />
              <button
                type="button"
                onClick={() => set('mediaImage', '')}
                className="font-data text-[10px] text-white/55 transition hover:text-pink-500"
              >
                REMOVE
              </button>
            </>
          )}
        </div>
        {uploadError && <p className="font-data text-[10px] text-pink-500">{uploadError}</p>}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="LINK PREVIEW" hint="optional · https://…" error={mediaError('mediaLink', draft.mediaLink)}>
            <TextInput
              value={draft.mediaLink}
              onChange={(value) => set('mediaLink', value)}
              onBlur={() => touch('mediaLink')}
              placeholder="https://demo.example"
              maxLength={512}
            />
          </Field>
          <Field label="REPOSITORY" hint="optional · https://…" error={mediaError('mediaRepo', draft.mediaRepo)}>
            <TextInput
              value={draft.mediaRepo}
              onChange={(value) => set('mediaRepo', value)}
              onBlur={() => touch('mediaRepo')}
              placeholder="https://github.com/you/thing"
              maxLength={512}
            />
          </Field>
        </div>
      </div>

      {/* F-018: the long body. Markdown-ish and rendered through the safe
          subset -- never as HTML. */}
      <Field
        label="DETAILS"
        hint={`optional · markdown-ish · ${draft.details.length}/${MAX_QUEST_DETAILS}`}
      >
        <TextArea
          value={draft.details}
          onChange={(value) => set('details', value)}
          placeholder={'The longer story. Paragraphs, - lists, **bold**, `code`, [links](https://…).'}
          maxLength={MAX_QUEST_DETAILS}
          rows={5}
        />
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <PrimaryButton
          onClick={() => void guardSubmit(() => onSubmit(draft))}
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

// The EVENTS tab of the org console (F-065).
//
// Create, edit and cancel events, and draw the check-in QR. The code is shown
// once because the server stores only its hash: losing it is recoverable by
// rotating it, which is why ROTATE sits next to the QR.

import { useState } from 'react'
import { api } from '../../lib/api/client'
import type { EventWithOrg } from '../../lib/db/event'
import { checkinUrl } from '../../lib/event/code'
import {
  Field,
  FormError,
  PrimaryButton,
  SecondaryButton,
  TextArea,
  TextInput,
} from '../forms/controls'
import { CalendarDays, Check, Loader2, Pencil, Plus, QrCode, Trash2 } from '../icons'
import { FancyQR, Panel, PanelHead } from '../sheet/ui'
import { formatDateTime } from '../../lib/format'

/** ISO instant -> the local `datetime-local` value the input shows. */
function toLocalInput(iso: string): string {
  const date = new Date(iso)
  const pad = (value: number) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(
    date.getHours(),
  )}:${pad(date.getMinutes())}`
}

/** `datetime-local` (local) -> ISO UTC, or null when empty/invalid. */
function fromLocalInput(value: string): string | null {
  if (value.trim() === '') return null
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/** Stored instants are UTC; say so rather than showing a bare slice. */
function shortWhen(iso: string): string {
  const formatted = formatDateTime(iso, 'UTC')
  return formatted ? `${formatted} UTC` : iso.slice(0, 16).replace('T', ' ')
}

export function EventPanel({
  handle,
  events,
  canIssue,
  onChanged,
}: {
  handle: string
  events: EventWithOrg[]
  canIssue: boolean
  onChanged: () => void
}) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [slug, setSlug] = useState('')
  const [description, setDescription] = useState('')
  const [startsAt, setStartsAt] = useState('')
  const [endsAt, setEndsAt] = useState('')
  const [location, setLocation] = useState('')
  const [url, setUrl] = useState('')
  const [capacity, setCapacity] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  /** event id -> plaintext code, held only until this panel unmounts. */
  const [codes, setCodes] = useState<Record<string, string>>({})
  const [shownCode, setShownCode] = useState<string | null>(null)

  const origin = typeof window === 'undefined' ? 'https://giftro.fun' : window.location.origin

  const reset = () => {
    setEditingId(null)
    setTitle('')
    setSlug('')
    setDescription('')
    setStartsAt('')
    setEndsAt('')
    setLocation('')
    setUrl('')
    setCapacity('')
    setError('')
  }

  const edit = (event: EventWithOrg) => {
    setEditingId(event.id)
    setTitle(event.title)
    setSlug(event.slug)
    setDescription(event.description ?? '')
    setStartsAt(toLocalInput(event.startsAt))
    setEndsAt(event.endsAt ? toLocalInput(event.endsAt) : '')
    setLocation(event.location ?? '')
    setUrl(event.url ?? '')
    setCapacity(event.capacity === null ? '' : String(event.capacity))
    setError('')
  }

  const submit = async () => {
    const starts = fromLocalInput(startsAt)
    if (title.trim().length === 0) {
      setError('A title is required.')
      return
    }
    if (!starts) {
      setError('A valid start date and time is required.')
      return
    }

    const capacityValue = capacity.trim() === '' ? null : Number(capacity)
    if (capacityValue !== null && (!Number.isInteger(capacityValue) || capacityValue < 1)) {
      setError('Capacity must be a positive whole number.')
      return
    }

    setBusy(true)
    setError('')

    const payload = {
      title,
      // Omitted when blank: create derives a slug from the title, edit keeps
      // the one it has.
      slug: slug.trim() || undefined,
      description: description.trim() || null,
      startsAt: starts,
      endsAt: fromLocalInput(endsAt),
      location: location.trim() || null,
      url: url.trim() || null,
      capacity: capacityValue,
    }

    if (editingId) {
      const result = await api.patch<{ id: string }>(
        `/api/org/${handle}/events/${editingId}`,
        payload,
      )
      setBusy(false)
      if (!result.ok) {
        setError(result.error.message)
        return
      }
      reset()
      onChanged()
      return
    }

    const result = await api.post<{ event: EventWithOrg; checkinCode: string | null }>(
      `/api/org/${handle}/events`,
      payload,
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }

    if (result.value.checkinCode) {
      setCodes((current) => ({ ...current, [result.value.event.id]: result.value.checkinCode! }))
      setShownCode(result.value.event.id)
    }
    reset()
    onChanged()
  }

  const rotate = async (id: string) => {
    setError('')
    const result = await api.post<{ code: string }>(`/api/org/${handle}/events/${id}/code`, {})
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setCodes((current) => ({ ...current, [id]: result.value.code }))
    setShownCode(id)
  }

  const cancel = async (id: string) => {
    setError('')
    const result = await api.delete(`/api/org/${handle}/events/${id}`)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    onChanged()
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)]">
      <Panel accent="sky">
        <PanelHead
          icon={<CalendarDays className="h-3.5 w-3.5" />}
          title="EVENTS"
          meta={`${events.length}`}
          accent="sky"
        />
        {error && (
          <div className="px-4 pt-3">
            <FormError message={error} />
          </div>
        )}
        {events.length === 0 ? (
          <p className="px-4 py-8 text-center font-data text-[11px] text-white/55">
            No events yet. An event is a page people RSVP to, a QR they check in with, and an
            attendance badge at the end.
          </p>
        ) : (
          <ul className="divide-y divide-white/8">
            {events.map((event) => (
              <li key={event.id} className="px-4 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href={`/events/${event.id}`}
                    className="min-w-0 flex-1 truncate font-display text-[12px] tracking-[0.12em] text-white hover:text-aqua-500"
                  >
                    {event.title}
                  </a>
                  <span
                    className={`cut-sm border px-2 py-0.5 font-display text-[9px] tracking-[0.16em] ${
                      event.status === 'CANCELLED'
                        ? 'border-pink-500/45 bg-pink-500/10 text-pink-500'
                        : 'border-aqua-500/45 bg-aqua-500/10 text-aqua-500'
                    }`}
                  >
                    {event.status}
                  </span>
                </div>
                <div className="mt-1 font-data text-[9px] text-white/55">
                  {shortWhen(event.startsAt)} UTC · {event.goingCount} going · {event.checkinCount}{' '}
                  checked in
                  {event.location ? ` · ${event.location}` : ''}
                </div>

                {canIssue && (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => edit(event)}
                      className="cut-sm slab flex items-center gap-1 px-2 py-1 font-display text-[9px] tracking-[0.16em] text-white/55 transition hover:text-white"
                    >
                      <Pencil className="h-3 w-3" /> EDIT
                    </button>
                    <button
                      type="button"
                      onClick={() => void rotate(event.id)}
                      className="cut-sm slab flex items-center gap-1 px-2 py-1 font-display text-[9px] tracking-[0.16em] text-white/55 transition hover:text-aqua-500"
                    >
                      <QrCode className="h-3 w-3" /> {codes[event.id] ? 'ROTATE CODE' : 'MAKE QR'}
                    </button>
                    {event.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        onClick={() => void cancel(event.id)}
                        className="cut-sm slab flex items-center gap-1 px-2 py-1 font-display text-[9px] tracking-[0.16em] text-white/45 transition hover:text-pink-500"
                      >
                        <Trash2 className="h-3 w-3" /> CANCEL
                      </button>
                    )}
                  </div>
                )}

                {shownCode === event.id && codes[event.id] && (
                  <div className="mt-3 flex flex-wrap items-center gap-4 border-t border-white/8 pt-3">
                    <FancyQR
                      text={checkinUrl(origin, event.id, codes[event.id])}
                      className="h-36 w-36 shrink-0"
                    />
                    <div className="min-w-0">
                      <div className="font-data text-[11px] tracking-[0.14em] text-aqua-500">
                        {codes[event.id]}
                      </div>
                      <p className="mt-1 max-w-[16rem] font-data text-[9px] leading-relaxed text-white/45">
                        The QR opens the check-in page. Shown once — rotate it if this screen is
                        lost.
                      </p>
                      <a
                        href={`/events/${event.id}/checkin?code=${codes[event.id]}`}
                        className="mt-1 inline-block font-data text-[9px] text-white/55 underline hover:text-white"
                      >
                        open the check-in page
                      </a>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel accent="aqua">
        <PanelHead
          icon={editingId ? <Pencil className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
          title={editingId ? 'EDIT EVENT' : 'NEW EVENT'}
          accent="aqua"
        />
        <div className="space-y-4 p-4">
          {canIssue ? (
            <>
              <Field label="TITLE">
                <TextInput
                  value={title}
                  onChange={setTitle}
                  maxLength={120}
                  placeholder="Devcon meetup"
                />
              </Field>
              <Field label="SLUG" hint="optional, unique per org">
                <TextInput
                  value={slug}
                  onChange={setSlug}
                  maxLength={48}
                  placeholder="devcon-meetup"
                />
              </Field>
              <Field label="DESCRIPTION" hint="optional">
                <TextArea
                  value={description}
                  onChange={setDescription}
                  maxLength={2000}
                  rows={3}
                  placeholder="What happens, who it is for"
                />
              </Field>
              <Field label="STARTS" hint="local time">
                <TextInput value={startsAt} onChange={setStartsAt} placeholder="2026-12-20T18:00" />
              </Field>
              <Field label="ENDS" hint="optional, local time">
                <TextInput value={endsAt} onChange={setEndsAt} placeholder="2026-12-20T21:00" />
              </Field>
              <Field label="LOCATION" hint="optional">
                <TextInput
                  value={location}
                  onChange={setLocation}
                  maxLength={160}
                  placeholder="Bangkok · or a link"
                />
              </Field>
              <Field label="EVENT LINK" hint="optional">
                <TextInput
                  value={url}
                  onChange={setUrl}
                  maxLength={512}
                  placeholder="https://lu.ma/…"
                />
              </Field>
              <Field label="CAPACITY" hint="optional">
                <TextInput
                  value={capacity}
                  onChange={setCapacity}
                  inputMode="numeric"
                  placeholder="unlimited"
                />
              </Field>

              {error && <FormError message={error} />}

              <div className="flex flex-wrap gap-2">
                <PrimaryButton
                  onClick={() => void submit()}
                  disabled={busy || title.trim().length === 0}
                >
                  {busy ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : editingId ? (
                    <Check className="h-3.5 w-3.5" />
                  ) : (
                    <Plus className="h-3.5 w-3.5" />
                  )}
                  {editingId ? 'SAVE EVENT' : 'CREATE EVENT'}
                </PrimaryButton>
                {editingId && <SecondaryButton onClick={reset}>CANCEL EDIT</SecondaryButton>}
              </div>
            </>
          ) : (
            <p className="font-data text-[11px] text-white/55">
              Your role can read events but not create them. Ask the org owner for ISSUER access.
            </p>
          )}
        </div>
      </Panel>
    </div>
  )
}

// F-112: the partner application form.
//
// Four fields and no wallet: a community can apply without owning a profile
// yet. The server validates every field; this only renders the reasons it
// returns, and says plainly that nothing is sent automatically.

import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api/client'
import { ArrowRight, Check } from '../icons'

type State = 'idle' | 'sending' | 'done'

const INPUT =
  'cut-sm w-full border border-white/12 bg-black/40 px-3 py-2.5 font-data text-[13px] text-white placeholder-white/55 transition focus:border-aqua-500'
const LABEL = 'mb-1.5 block font-display text-[10px] tracking-[0.2em] text-white/55'

export function PartnerForm() {
  const [name, setName] = useState('')
  const [contact, setContact] = useState('')
  const [link, setLink] = useState('')
  const [about, setAbout] = useState('')
  const [state, setState] = useState<State>('idle')
  const [error, setError] = useState('')
  const [fields, setFields] = useState<Record<string, string>>({})

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (state === 'sending') return

    setState('sending')
    setError('')
    setFields({})

    const result = await api.post<{ id: string }>('/api/partner-request', {
      name,
      contact,
      ...(link.trim() ? { link: link.trim() } : {}),
      about,
    })

    if (result.ok) {
      setState('done')
      setName('')
      setContact('')
      setLink('')
      setAbout('')
      return
    }

    setState('idle')
    setFields(result.error.fields)
    setError(result.error.message)
  }

  if (state === 'done') {
    return (
      <div className="cut-sm slab flex items-start gap-3 p-4">
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-aqua-500" />
        <div>
          <p className="font-display text-[11px] tracking-[0.18em] text-aqua-500">
            APPLICATION RECEIVED
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-white/60">
            It is stored for review. No email was sent and nothing was created
            automatically -- a person reads it and replies to the contact you gave.
          </p>
        </div>
      </div>
    )
  }

  const reason = (field: string) =>
    fields[field] ? <p className="mt-1 font-data text-[10px] text-pink-500">{fields[field]}</p> : null

  return (
    <form onSubmit={submit} className="w-full max-w-xl space-y-3">
      <div>
        <label htmlFor="partner-name" className={LABEL}>
          COMMUNITY OR ORG
        </label>
        <input
          id="partner-name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="Superteam TH"
          maxLength={80}
          aria-invalid={fields.name ? true : undefined}
          className={INPUT}
        />
        {reason('name')}
      </div>

      <div>
        <label htmlFor="partner-contact" className={LABEL}>
          CONTACT
        </label>
        <input
          id="partner-contact"
          value={contact}
          onChange={(event) => setContact(event.target.value)}
          placeholder="email, @handle or both"
          maxLength={200}
          aria-invalid={fields.contact ? true : undefined}
          className={INPUT}
        />
        {reason('contact')}
      </div>

      <div>
        <label htmlFor="partner-link" className={LABEL}>
          LINK <span className="font-data tracking-normal text-white/55">optional</span>
        </label>
        <input
          id="partner-link"
          value={link}
          onChange={(event) => setLink(event.target.value)}
          placeholder="https://your-community.example"
          maxLength={300}
          aria-invalid={fields.link ? true : undefined}
          className={INPUT}
        />
        {reason('link')}
      </div>

      <div>
        <label htmlFor="partner-about" className={LABEL}>
          WHAT YOU DO
        </label>
        <textarea
          id="partner-about"
          value={about}
          onChange={(event) => setAbout(event.target.value)}
          placeholder="Who your community is, what you would issue badges for, and what you need from Giftro."
          maxLength={1000}
          rows={4}
          aria-invalid={fields.about ? true : undefined}
          className={INPUT}
        />
        {reason('about')}
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={state === 'sending'}
          className="cut-sm flex items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-5 py-3 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110 disabled:opacity-40"
        >
          {state === 'sending' ? 'SENDING…' : 'APPLY'} <ArrowRight className="h-3.5 w-3.5" />
        </button>
        <p className="font-data text-[10px] leading-relaxed text-white/55">
          {error || 'Stored in Giftro’s database. No wallet is connected and no email is sent.'}
        </p>
      </div>
    </form>
  )
}

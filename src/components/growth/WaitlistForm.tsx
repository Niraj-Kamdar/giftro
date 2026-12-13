// F-114: the waitlist capture form.
//
// One field for both kinds of contact -- an email or a Solana wallet -- and the
// server classifies it. The client does no validation it cannot do honestly
// (the wallet base58 check lives once, in the shared module) and shows the
// field reason the API returns.
//
// The success copy is deliberately the same whether the contact was new or
// already listed: the endpoint does not reveal which, and the UI must not add
// that oracle back.

import { useState, type FormEvent } from 'react'
import { api } from '../../lib/api/client'
import { ArrowRight, Check } from '../icons'

type State = 'idle' | 'sending' | 'done'

export function WaitlistForm() {
  const [contact, setContact] = useState('')
  const [note, setNote] = useState('')
  const [state, setState] = useState<State>('idle')
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (state === 'sending') return

    setState('sending')
    setError('')
    setFieldError('')

    const result = await api.post<{ status: string }>('/api/waitlist', {
      contact,
      ...(note.trim() ? { note } : {}),
    })

    if (result.ok) {
      setState('done')
      setContact('')
      setNote('')
      return
    }

    setState('idle')
    setFieldError(result.error.fields.contact ?? '')
    setError(result.error.message)
  }

  if (state === 'done') {
    return (
      <div className="cut-sm slab flex items-start gap-3 p-4">
        <Check className="mt-0.5 h-4 w-4 shrink-0 text-aqua-500" />
        <div>
          <p className="font-display text-[11px] tracking-[0.18em] text-aqua-500">
            YOU&rsquo;RE ON THE LIST
          </p>
          <p className="mt-1 text-[13px] leading-relaxed text-white/60">
            Nothing was sent to your inbox. This only stores the contact you gave us so
            launch can reach it later.
          </p>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="w-full max-w-lg">
      <label
        htmlFor="waitlist-contact"
        className="mb-1.5 block font-display text-[10px] tracking-[0.2em] text-white/55"
      >
        EMAIL OR SOLANA WALLET
      </label>
      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          id="waitlist-contact"
          type="text"
          value={contact}
          onChange={(event) => setContact(event.target.value)}
          placeholder="you@example.com or a wallet address"
          maxLength={320}
          autoComplete="email"
          aria-invalid={fieldError ? true : undefined}
          className="cut-sm w-full min-w-0 flex-1 border border-white/12 bg-black/40 px-3 py-3 font-data text-[14px] text-white placeholder-white/55 transition focus:border-aqua-500 focus:shadow-[0_0_0_1px_#00f5d4]"
        />
        <button
          type="submit"
          disabled={state === 'sending'}
          className="cut-sm flex shrink-0 items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-5 py-3 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition hover:brightness-110 disabled:opacity-40"
        >
          {state === 'sending' ? 'JOINING…' : 'JOIN'} <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      <label
        htmlFor="waitlist-note"
        className="mt-3 mb-1.5 block font-display text-[10px] tracking-[0.2em] text-white/55"
      >
        ANYTHING ELSE <span className="font-data tracking-normal text-white/55">optional</span>
      </label>
      <input
        id="waitlist-note"
        type="text"
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder="what you build, or what you want from launch"
        maxLength={280}
        className="cut-sm w-full border border-white/12 bg-black/40 px-3 py-2.5 font-data text-[13px] text-white placeholder-white/55 transition focus:border-aqua-500"
      />

      <p
        className={`mt-2 font-data text-[11px] ${fieldError || error ? 'text-pink-500' : 'text-white/55'}`}
      >
        {fieldError || error || 'Stored in Giftro’s database. No email is sent, and no wallet is connected.'}
      </p>
    </form>
  )
}

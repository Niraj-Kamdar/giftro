// The newsletter, in one island: subscribe, confirm, or leave.
//
// Three modes because they are one flow and all land on the same URL:
//   /digest/newsletter                 ask for an address
//   /digest/newsletter?confirm=…       spend the double opt-in link
//   /digest/newsletter?unsubscribe=…   leave the list
//
// Nothing is confirmed or unsubscribed on page load. Mail clients and link
// scanners prefetch URLs, so a token has to be spent by a click, not a render.

import { useState } from 'react'
import { ArrowLeft, Check, Loader2, Mail } from '../icons'
import { Field, FormError, PrimaryButton, TextInput } from '../forms/controls'
import { api } from '../../lib/api/client'
import { Wordmark } from '../Wordmark'

type Mode =
  | { kind: 'subscribe' }
  | { kind: 'confirm'; token: string }
  | { kind: 'unsubscribe'; token: string }

function readMode(): Mode {
  if (typeof window === 'undefined') return { kind: 'subscribe' }
  const params = new URLSearchParams(window.location.search)
  const confirm = params.get('confirm')
  if (confirm) return { kind: 'confirm', token: confirm }
  const unsubscribe = params.get('unsubscribe')
  if (unsubscribe) return { kind: 'unsubscribe', token: unsubscribe }
  return { kind: 'subscribe' }
}

const COPY: Record<Mode['kind'], { title: string; blurb: string }> = {
  subscribe: {
    title: 'THE GIFTRO DIGEST, BY EMAIL',
    blurb:
      'What moved this week -- new giftros, trending builders, badges handed out -- read at giftro.fun/digest. We mail the same issue. Double opt-in: nothing is sent until you confirm the link we email you.',
  },
  confirm: {
    title: 'CONFIRM YOUR SUBSCRIPTION',
    blurb: 'One click confirms this inbox. After that, each issue carries its own unsubscribe link.',
  },
  unsubscribe: {
    title: 'LEAVE THE LIST',
    blurb: 'One click and this inbox stops getting the digest. It is immediate and needs no reason.',
  },
}

export function Newsletter() {
  // client:only, so window exists; the initializer reads the link's token once.
  const [mode] = useState(readMode)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const copy = COPY[mode.kind]

  const request = async () => {
    setBusy(true)
    setError('')
    const result = await api.post('/api/newsletter/subscribe', { email: email.trim() })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setDone(
      'If that address can receive mail, a confirmation link is on its way. It expires in 48 hours.',
    )
  }

  const confirm = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<{ confirmed: boolean }>('/api/newsletter/confirm', {
      token: mode.kind === 'confirm' ? mode.token : '',
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setDone(
      result.value.confirmed
        ? 'You are subscribed. The next issue will arrive by email.'
        : 'That link was already used, expired, or was never valid.',
    )
  }

  const unsubscribe = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<{ unsubscribed: boolean }>('/api/newsletter/unsubscribe', {
      token: mode.kind === 'unsubscribe' ? mode.token : '',
    })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setDone(
      result.value.unsubscribed
        ? 'You are off the list. No more digest emails to this inbox.'
        : 'That link was not recognised, so nothing changed.',
    )
  }

  return (
    <div className="relative flex min-h-screen flex-col bg-[#04040a] text-white">
      <div className="pointer-events-none fixed inset-0 z-0">
        <div className="deco-grid absolute inset-0" />
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_25%,#04040a_92%)]" />
      </div>

      <header className="relative z-10 border-b border-white/8">
        <div className="mx-auto flex max-w-3xl items-center px-3 py-2 sm:px-4">
          <a href="/" className="flex min-h-11 items-center">
            <Wordmark />
          </a>
        </div>
      </header>

      <main className="relative z-10 mx-auto w-full max-w-md flex-1 px-4 py-10">
        <h1 className="font-display text-2xl font-bold tracking-tight">{copy.title}</h1>
        <p className="mt-2 mb-7 text-[14px] leading-relaxed text-white/55">{copy.blurb}</p>

        {error && <FormError message={error} />}

        {done ? (
          <div className="cut-sm border border-aqua-500/30 bg-aqua-500/5 p-4">
            <p className="flex items-center gap-2 font-display text-[11px] tracking-[0.2em] text-aqua-500">
              <Check className="h-3.5 w-3.5" /> DONE
            </p>
            <p className="mt-2 font-data text-[11px] leading-relaxed text-white/55">{done}</p>
            <a
              href="/digest"
              className="mt-3 inline-flex items-center gap-1.5 font-data text-[10px] text-white/55 transition hover:text-white"
            >
              READ THIS WEEK&apos;S DIGEST
            </a>
          </div>
        ) : mode.kind === 'subscribe' ? (
          <>
            <Field label="EMAIL" error={error}>
              <TextInput
                value={email}
                onChange={setEmail}
                placeholder="you@you.dev"
                maxLength={254}
              />
            </Field>
            <div className="mt-4">
              <PrimaryButton onClick={() => void request()} disabled={busy || !email.trim()}>
                {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                {busy ? 'SENDING' : 'SEND ME THE CONFIRMATION'}
              </PrimaryButton>
            </div>
            <p className="mt-3 font-data text-[10px] leading-relaxed text-white/55">
              We answer the same way whether or not the address is already on the list.
            </p>
          </>
        ) : (
          <PrimaryButton
            onClick={() => void (mode.kind === 'confirm' ? confirm() : unsubscribe())}
            disabled={busy}
          >
            {busy ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            {busy
              ? 'WORKING'
              : mode.kind === 'confirm'
                ? 'CONFIRM SUBSCRIPTION'
                : 'UNSUBSCRIBE'}
          </PrimaryButton>
        )}

        <a
          href="/digest"
          className="mt-8 inline-flex items-center gap-1.5 font-data text-[10px] text-white/55 transition hover:text-white/75"
        >
          <ArrowLeft className="h-3 w-3" /> back to the digest
        </a>
      </main>
    </div>
  )
}

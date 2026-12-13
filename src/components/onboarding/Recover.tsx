// Email recovery: ask for a link, or spend one.
//
// Two modes in one page because they are one flow: /recover asks for an
// address, and the link it would mail comes back to /recover?token=….
// The token is read from window.location rather than Astro.url on purpose --
// the page is static, so the build-time URL is the same for everybody.

import { useState } from 'react'
import { Mail, Loader2, Check, ArrowLeft } from '../icons'
import { Field, FormError, PrimaryButton, TextInput } from '../forms/controls'
import { api } from '../../lib/api/client'
import { Wordmark } from '../Wordmark'

function tokenFromQuery(): string {
  if (typeof window === 'undefined') return ''
  return new URLSearchParams(window.location.search).get('token') ?? ''
}

export function Recover() {
  // client:only, so window exists; the initializer reads the link's token once.
  const [token] = useState(tokenFromQuery)
  const [email, setEmail] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)

  const request = async () => {
    setBusy(true)
    setError('')
    const result = await api.post('/api/recovery/request', { email: email.trim() })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setSent(true)
  }

  const verify = async () => {
    setBusy(true)
    setError('')
    const result = await api.post<{ handle: string }>('/api/recovery/verify', { token })
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    window.location.href = `/${result.value.handle}/edit`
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
        <h1 className="font-display text-2xl font-bold tracking-tight">
          {token ? 'USE YOUR RECOVERY LINK' : 'RECOVER YOUR ACCOUNT'}
        </h1>
        <p className="mt-2 mb-7 text-[14px] leading-relaxed text-white/55">
          {token
            ? 'The link signs this browser in to the account it was issued for. It works once.'
            : 'Lost the wallet that owns your giftro? If you saved a contact email, we can mail you a one-time link.'}
        </p>

        {token ? (
          <>
            {error && <FormError message={error} />}
            <div className="mt-4">
              <PrimaryButton onClick={() => void verify()} disabled={busy}>
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Check className="h-3.5 w-3.5" />
                )}
                {busy ? 'CHECKING' : 'SIGN ME IN'}
              </PrimaryButton>
            </div>
          </>
        ) : sent ? (
          <div className="cut-sm border border-aqua-500/30 bg-aqua-500/5 p-4">
            <p className="flex items-center gap-2 font-display text-[11px] tracking-[0.2em] text-aqua-500">
              <Check className="h-3.5 w-3.5" /> CHECK YOUR INBOX
            </p>
            <p className="mt-2 font-data text-[11px] leading-relaxed text-white/55">
              If that address is on a giftro, a link is on its way. It expires in 15
              minutes and works once. Nothing arrived? Email delivery may not be
              enabled on this deployment yet.
            </p>
          </div>
        ) : (
          <>
            <Field label="CONTACT EMAIL" error={error}>
              <TextInput
                value={email}
                onChange={setEmail}
                placeholder="you@you.dev"
                maxLength={254}
              />
            </Field>
            <div className="mt-4">
              <PrimaryButton onClick={() => void request()} disabled={busy || !email.trim()}>
                {busy ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Mail className="h-3.5 w-3.5" />
                )}
                {busy ? 'SENDING' : 'EMAIL ME A LINK'}
              </PrimaryButton>
            </div>
            <p className="mt-3 font-data text-[10px] leading-relaxed text-white/55">
              We answer the same way whether or not the address is on an account.
            </p>
          </>
        )}

        <a
          href="/"
          className="mt-8 inline-flex items-center gap-1.5 font-data text-[10px] text-white/55 transition hover:text-white/75"
        >
          <ArrowLeft className="h-3 w-3" /> back to giftro
        </a>
      </main>
    </div>
  )
}

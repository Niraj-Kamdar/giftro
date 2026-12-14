// F-105 + F-111: the owner's short links and the badge snippet.
//
// A link is either a profile (a handle) or an https URL. The client sends what
// was typed and the server decides whether it is an allowed target -- the
// private-range and open-redirect rules live in one place, in the shared
// module, and duplicating them here would be a second answer to disagree with.
//
// The widget block is here because this is the "share" corner of the editor:
// the SVG endpoint is public, and the snippet is the whole point of it.

import { useEffect, useState, type FormEvent } from 'react'
import { api } from '../../lib/api/client'
import { ArrowRight, Loader2, Plus, Trash2 } from '../icons'
import { CopyButton } from './CopyButton'
import { SkeletonText } from '../ui/Skeleton'

type ShortLink = {
  id: string
  code: string
  target: { kind: 'profile'; handle: string } | { kind: 'url'; url: string }
  clicks: number
  createdAt: string
}

const targetLabel = (link: ShortLink) =>
  link.target.kind === 'profile' ? `@${link.target.handle}` : link.target.url

const fieldClass =
  'cut-sm w-full border border-white/12 bg-black/40 px-2.5 py-2 font-data text-[12px] text-white placeholder-white/55 transition focus:border-aqua-500'

export function ShareLinksPanel({ handle }: { handle: string }) {
  const [links, setLinks] = useState<ShortLink[] | null>(null)
  const [target, setTarget] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = () => {
    api.get<{ links: ShortLink[] }>('/api/links').then((result) => {
      if (result.ok) setLinks(result.value.links)
      else setError(result.error.message)
    })
  }

  useEffect(load, [])

  const create = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    setFieldError('')

    const result = await api.post<ShortLink>('/api/links', {
      target,
      ...(code.trim() ? { code: code.trim() } : {}),
    })

    if (result.ok) {
      setLinks((current) => [result.value, ...(current ?? [])])
      setTarget('')
      setCode('')
    } else {
      setError(result.error.message)
      setFieldError(result.error.fields.target ?? result.error.fields.code ?? '')
    }
    setBusy(false)
  }

  const remove = async (link: ShortLink) => {
    setError('')
    const result = await api.delete(`/api/links/${link.id}`)
    if (result.ok) setLinks((current) => (current ?? []).filter((entry) => entry.id !== link.id))
    else setError(result.error.message)
  }

  const origin = typeof window === 'undefined' ? '' : window.location.origin
  const snippet = `<a href="${origin}/${handle}" rel="noopener"><img src="${origin}/api/widget/${handle}.svg" alt="Giftro badge for ${handle}" width="340" height="96" loading="lazy" /></a>`

  return (
    <section className="slab cut-sm p-4" aria-labelledby="share-links-heading">
      <h2
        id="share-links-heading"
        className="font-display text-[10px] tracking-[0.2em] text-white/55"
      >
        SHARE LINKS
      </h2>

      <form onSubmit={create} className="mt-2 space-y-2">
        <div className="grid gap-2 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_auto]">
          <input
            value={target}
            onChange={(event) => setTarget(event.target.value)}
            placeholder="a handle or https://…"
            aria-label="Short link target"
            className={fieldClass}
          />
          <input
            value={code}
            onChange={(event) => setCode(event.target.value)}
            placeholder="code (optional)"
            aria-label="Short link code"
            maxLength={32}
            className={fieldClass}
          />
          <button
            type="submit"
            disabled={busy || !target.trim()}
            className="cut-sm flex items-center justify-center gap-1.5 border border-aqua-500/35 bg-aqua-500/8 px-3 py-2 font-display text-[10px] tracking-[0.16em] text-aqua-500 transition hover:bg-aqua-500/15 disabled:opacity-35"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            ADD
          </button>
        </div>
        {(fieldError || error) && (
          <p className="font-data text-[10px] text-pink-500">{fieldError || error}</p>
        )}
        <p className="font-data text-[10px] leading-relaxed text-white/35">
          Only https targets on the public internet, or a Giftro handle. Private
          addresses and other schemes are refused on the server.
        </p>
      </form>

      {!links ? (
        <SkeletonText lines={2} className="mt-3" />
      ) : links.length === 0 ? (
        <p className="mt-3 font-data text-[11px] text-white/40">No links yet.</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {links.map((link) => (
            <li key={link.id} className="flex flex-wrap items-center gap-2 border-t border-white/5 pt-1.5">
              <code className="font-data text-[11px] text-aqua-500">/go/{link.code}</code>
              <ArrowRight className="h-2.5 w-2.5 shrink-0 text-white/30" />
              <span className="min-w-0 flex-1 truncate font-data text-[10px] text-white/50">
                {targetLabel(link)}
              </span>
              <span className="font-data text-[9px] text-white/35">{link.clicks} clicks</span>
              <CopyButton text={`${origin}/go/${link.code}`} label="" />
              <button
                type="button"
                onClick={() => remove(link)}
                aria-label={`Delete /go/${link.code}`}
                className="cut-sm border border-white/10 p-1.5 text-white/45 transition hover:border-pink-500/40 hover:text-pink-500"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 border-t border-white/8 pt-3">
        <h3 className="font-display text-[10px] tracking-[0.2em] text-white/55">BADGE WIDGET</h3>
        <p className="mt-1 font-data text-[10px] leading-relaxed text-white/35">
          A script-free SVG for your own site or README. It shows your handle, level
          and badge count, and links back.
        </p>
        <div className="mt-2 flex items-center gap-2">
          <code className="cut-sm min-w-0 flex-1 truncate border border-white/10 bg-black/40 px-2 py-1 font-data text-[10px] text-white/50">
            /api/widget/{handle}.svg
          </code>
          <CopyButton text={snippet} label="COPY SNIPPET" />
        </div>
      </div>
    </section>
  )
}

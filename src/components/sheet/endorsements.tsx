// Endorsements: the part of a sheet written by other people.
//
// Unlike the badge wall, these are not issued by an org and carry no Aura --
// they are prose, attributed, and the two ends both have a say: the author can
// delete one, the target can hide it. The panel is interactive on a
// `client:load` sheet without mounting a wallet stack: `useSession` reads the
// cookie, and the writes go through the ordinary API with the cookie attached.
//
// Nothing here renders differently before mount. `useSession`'s server snapshot
// is the unchecked state, so SSR shows the list and no owner actions, and the
// actions appear after hydration -- never a mismatch.

import { useState } from 'react'
import { Eye, Heart, Loader2, Stamp, Trash2 } from '../icons'
import { useSession } from '../../hooks/useSession'
import { api } from '../../lib/api/client'
import type { EndorsementOnSheet } from '../../lib/db/endorsement'
import { MAX_ENDORSEMENT_LENGTH } from '../../lib/validation/endorsement'
import { formatMonth } from '../../lib/sheet/view'
import { PrimaryButton, TextArea } from '../forms/controls'
import { ACCENT, Panel, PanelHead } from './ui'

type Target = { id: string; handle: string; displayName: string }

export function EndorsementsBlock({
  target,
  endorsements,
  readOnly = false,
}: {
  target: Target
  endorsements: readonly EndorsementOnSheet[]
  /** The editor's live preview: show the panel, not a form that writes for real. */
  readOnly?: boolean
}) {
  const { checked, profile: viewer } = useSession()

  const [items, setItems] = useState<EndorsementOnSheet[]>([...endorsements])
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState('')

  const submit = async () => {
    if (!body.trim()) return
    setBusy('post')
    setError('')

    const result = await api.post<EndorsementOnSheet>(
      `/api/profile/${encodeURIComponent(target.handle)}/endorsements`,
      { body: body.trim() },
    )
    setBusy(null)

    if (!result.ok) {
      setError(result.error.message)
      return
    }

    setItems((current) => [result.value, ...current])
    setBody('')
  }

  const remove = async (id: string) => {
    setBusy(id)
    setError('')

    const result = await api.delete(`/api/endorsement/${encodeURIComponent(id)}`)
    setBusy(null)

    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setItems((current) => current.filter((item) => item.id !== id))
  }

  const hide = async (id: string) => {
    setBusy(id)
    setError('')

    const result = await api.patch(`/api/endorsement/${encodeURIComponent(id)}`, {
      hidden: true,
    })
    setBusy(null)

    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setItems((current) => current.filter((item) => item.id !== id))
  }

  const isTarget = viewer?.id === target.id

  return (
    <Panel className="lg:col-span-12" accent="pink" delay={340} bodyClass="relative">
      <PanelHead
        icon={<Stamp className="h-3.5 w-3.5" />}
        title="ENDORSEMENTS"
        meta={items.length > 0 ? `${items.length} WRITTEN` : 'NONE YET'}
        accent="pink"
      />

      {items.length > 0 ? (
        <div className="grid gap-2 p-3 md:grid-cols-2">
          {items.map((item) => (
            <EndorsementCard
              key={item.id}
              endorsement={item}
              busy={busy === item.id}
              canDelete={!readOnly && viewer?.id === item.endorserProfileId}
              canHide={!readOnly && isTarget}
              onDelete={() => void remove(item.id)}
              onHide={() => void hide(item.id)}
            />
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 py-8 text-center">
          <Heart className="h-5 w-5 text-white/55" />
          <p className="font-data text-[11px] leading-relaxed text-white/55">
            Nobody has endorsed {target.displayName} yet. An endorsement is a
            sentence somebody else wrote about this sheet — not a vote, and not
            Aura.
          </p>
        </div>
      )}

      {!readOnly && (
        <div className="border-t border-white/10 p-3">
          {error && <p className="mb-2 font-data text-[10px] text-pink-500">{error}</p>}

          {!checked ? null : !viewer ? (
            <p className="font-data text-[10px] leading-relaxed text-white/55">
              Connect a wallet that owns a giftro to write one.
            </p>
          ) : isTarget ? (
            <p className="font-data text-[10px] leading-relaxed text-white/55">
              This is your sheet. Endorsements are written by other people — and
              you can hide any of them above.
            </p>
          ) : (
            <div className="space-y-2">
              <TextArea
                value={body}
                onChange={setBody}
                maxLength={MAX_ENDORSEMENT_LENGTH}
                rows={2}
                accent="pink"
                placeholder={`What has ${target.displayName} done that you would vouch for?`}
              />
              <div className="flex items-center gap-3">
                <span className="font-data text-[10px] text-white/40">
                  {body.length}/{MAX_ENDORSEMENT_LENGTH}
                </span>
                <span className="flex-1" />
                <PrimaryButton
                  onClick={() => void submit()}
                  disabled={busy !== null || !body.trim()}
                >
                  {busy === 'post' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Stamp className="h-3.5 w-3.5" />
                  )}
                  {busy === 'post' ? 'WRITING' : 'ENDORSE'}
                </PrimaryButton>
              </div>
            </div>
          )}
        </div>
      )}
    </Panel>
  )
}

function EndorsementCard({
  endorsement,
  busy,
  canDelete,
  canHide,
  onDelete,
  onHide,
}: {
  endorsement: EndorsementOnSheet
  busy: boolean
  canDelete: boolean
  canHide: boolean
  onDelete: () => void
  onHide: () => void
}) {
  const month = formatMonth(endorsement.createdAt.slice(0, 10))

  return (
    <article
      className="slab cut-sm relative flex flex-col gap-2 overflow-hidden p-3 ps-4"
      style={{ '--accent': ACCENT.pink } as React.CSSProperties}
    >
      <span className="tick absolute inset-y-0 start-0 w-[2px]" />

      <header className="flex flex-wrap items-center gap-2">
        <a
          href={`/${endorsement.endorserHandle}`}
          className="font-display text-[11px] tracking-[0.14em] text-white transition hover:text-pink-500"
        >
          @{endorsement.endorserHandle}
        </a>
        {endorsement.endorserTitle && (
          <span className="font-data text-[9px] text-white/40">
            {endorsement.endorserTitle}
          </span>
        )}
        <span className="flex-1" />
        {month && <span className="font-data text-[9px] text-white/40">{month}</span>}
      </header>

      <p className="text-[12px] leading-relaxed text-white/65">{endorsement.body}</p>

      <footer className="mt-auto flex flex-wrap items-center gap-3 font-display text-[9px] tracking-[0.16em] text-white/40">
        {canDelete && (
          <button
            type="button"
            disabled={busy}
            onClick={onDelete}
            className="inline-flex items-center gap-1 transition enabled:hover:text-pink-500 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Trash2 className="h-3 w-3" />}
            DELETE
          </button>
        )}
        {canHide && (
          <button
            type="button"
            disabled={busy}
            onClick={onHide}
            className="inline-flex items-center gap-1 transition enabled:hover:text-banana-500 disabled:opacity-40"
          >
            {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Eye className="h-3 w-3" />}
            HIDE
          </button>
        )}
        <a
          href={`/report?handle=${encodeURIComponent(endorsement.endorserHandle)}`}
          className="inline-flex items-center gap-1 transition hover:text-pink-500"
        >
          REPORT
        </a>
      </footer>
    </article>
  )
}

// The inbox panel. Same modal shape as `AccountMenu` and for the same reason:
// one component has to work in a header at every width, and a centred dialog
// does not have to know which one it is in.
//
// Pagination is explicit (LOAD MORE) rather than infinite scroll: this list is
// short, and a scroll listener inside a modal is a lot of machinery for a
// second page that most people never reach.

import { useCallback, useEffect, useState } from 'react'
import { Portal } from '../Portal'
import { Bell, Loader2, X } from '../icons'
import { SecondaryButton } from '../forms/controls'
import { api } from '../../lib/api/client'
import { relativeTime } from '../../lib/notification/format'

export type InboxNotification = {
  id: string
  kind: string
  title: string
  body: string | null
  href: string | null
  readAt: string | null
  createdAt: string
}

export type InboxPage = {
  notifications: InboxNotification[]
  unread: number
  total: number
  limit: number
  offset: number
  hasMore: boolean
}

const PAGE_SIZE = 20

export function NotificationInbox({
  onClose,
  onUnreadChange,
}: {
  onClose: () => void
  /** Must be stable (`setState` from the parent): it is a dependency of the fetch below. */
  onUnreadChange: (unread: number) => void
}) {
  const [items, setItems] = useState<InboxNotification[]>([])
  const [unread, setUnread] = useState(0)
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const publishUnread = useCallback(
    (next: number) => {
      setUnread(next)
      onUnreadChange(next)
    },
    [onUnreadChange],
  )

  // The first page is fetched here rather than through a `load()` helper: the
  // helper sets `loading` synchronously, and an effect that does that is a
  // cascading render. State is only touched from the promise's callback.
  useEffect(() => {
    let cancelled = false
    void api
      .get<InboxPage>(`/api/notifications?limit=${PAGE_SIZE}&offset=0`)
      .then((result) => {
        if (cancelled) return
        setLoading(false)
        if (!result.ok) {
          setError(result.error.message)
          return
        }
        setItems(result.value.notifications)
        setTotal(result.value.total)
        setUnread(result.value.unread)
        onUnreadChange(result.value.unread)
      })

    return () => {
      cancelled = true
    }
  }, [onUnreadChange])

  const loadMore = async (): Promise<void> => {
    setLoading(true)
    setError('')

    const result = await api.get<InboxPage>(
      `/api/notifications?limit=${PAGE_SIZE}&offset=${items.length}`,
    )
    setLoading(false)

    if (!result.ok) {
      setError(result.error.message)
      return
    }

    setItems((current) => [...current, ...result.value.notifications])
    setTotal(result.value.total)
    publishUnread(result.value.unread)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const markRead = async (item: InboxNotification): Promise<void> => {
    if (item.readAt) return

    const result = await api.post<undefined>(`/api/notifications/${item.id}/read`, {})
    if (!result.ok) {
      setError(result.error.message)
      return
    }

    const readAt = new Date().toISOString()
    setItems((current) =>
      current.map((row) => (row.id === item.id ? { ...row, readAt } : row)),
    )
    publishUnread(Math.max(0, unread - 1))
  }

  const markAll = async (): Promise<void> => {
    const result = await api.post<{ marked: number }>('/api/notifications/read-all', {})
    if (!result.ok) {
      setError(result.error.message)
      return
    }

    const readAt = new Date().toISOString()
    setItems((current) =>
      current.map((row) => (row.readAt ? row : { ...row, readAt })),
    )
    publishUnread(0)
  }

  return (
    <Portal>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="absolute inset-0 bg-black/75 backdrop-blur-sm"
        />

        <div
          role="dialog"
          aria-modal="true"
          aria-label="Notifications"
          className="cut-lg relative flex max-h-[80dvh] w-full max-w-md flex-col border border-white/12 bg-[#08080f] shadow-[0_0_60px_rgba(0,0,0,0.6)]"
        >
          <div className="flex items-center gap-2 px-4 py-2">
            <h2 className="flex-1 font-display text-[11px] tracking-[0.2em] text-white/80">
              NOTIFICATIONS
            </h2>
            {unread > 0 && (
              <button
                type="button"
                onClick={() => void markAll()}
                className="font-display text-[9px] tracking-[0.18em] text-aqua-500 transition hover:text-aqua-500/70"
              >
                MARK ALL READ
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="flex h-11 w-11 items-center justify-center text-white/55 transition hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {error && (
            <p className="border-t border-pink-500/20 bg-pink-500/5 px-4 py-2 font-data text-[10px] leading-relaxed text-pink-500">
              {error}
            </p>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto border-t border-white/8">
            {loading && items.length === 0 ? (
              <div className="flex items-center justify-center gap-2 px-4 py-10 font-data text-[11px] text-white/55">
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> loading…
              </div>
            ) : items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                <Bell className="h-5 w-5 text-white/25" />
                <p className="font-display text-[10px] tracking-[0.18em] text-white/55">
                  NOTHING YET
                </p>
                <p className="max-w-[16rem] font-data text-[10px] leading-relaxed text-white/55">
                  Badges, org decisions and mints land here. Issued a badge? It shows up the
                  moment it is yours.
                </p>
              </div>
            ) : (
              items.map((item) => {
                const rowClass =
                  'flex w-full items-start gap-2.5 border-b border-white/6 px-4 py-3 text-left transition last:border-b-0 hover:bg-white/4'
                const content = (
                  <>
                    <span
                      aria-hidden
                      className={`mt-1 h-1.5 w-1.5 shrink-0 ${
                        item.readAt ? 'bg-white/15' : 'bg-aqua-500'
                      }`}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex items-baseline gap-2">
                        <span
                          className={`min-w-0 flex-1 truncate font-display text-[11px] tracking-[0.06em] ${
                            item.readAt ? 'text-white/55' : 'text-white/85'
                          }`}
                        >
                          {item.title}
                        </span>
                        <span className="shrink-0 font-data text-[9px] text-white/40">
                          {relativeTime(item.createdAt)}
                        </span>
                      </span>
                      {item.body && (
                        <span className="mt-0.5 block font-data text-[10px] leading-relaxed text-white/55">
                          {item.body}
                        </span>
                      )}
                    </span>
                  </>
                )

                return item.href ? (
                  <a
                    key={item.id}
                    href={item.href}
                    // Mark first, then follow: a plain anchor would navigate
                    // away before the POST could be sent.
                    onClick={(event) => {
                      if (item.readAt) return
                      event.preventDefault()
                      void markRead(item).finally(() => {
                        window.location.assign(item.href!)
                      })
                    }}
                    className={rowClass}
                  >
                    {content}
                  </a>
                ) : (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => void markRead(item)}
                    className={rowClass}
                  >
                    {content}
                  </button>
                )
              })
            )}
          </div>

          {items.length < total && (
            <div className="border-t border-white/8 p-3">
              <SecondaryButton
                className="w-full"
                disabled={loading}
                onClick={() => void loadMore()}
              >
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                {loading ? 'LOADING' : 'LOAD MORE'}
              </SecondaryButton>
            </div>
          )}
        </div>
      </div>
    </Portal>
  )
}

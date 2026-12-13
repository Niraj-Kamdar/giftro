// The two notification switches, shown in the account menu.
//
// IN-APP decides whether an event lands in the bell's inbox at all; EMAIL only
// decides whether one is queued for a contact address that already exists in
// settings. Nothing here claims delivery: no provider is bound in this
// deployment, so the email switch is honest about being a queue.

import { useEffect, useState } from 'react'
import { Toggle } from '../forms/controls'
import { api } from '../../lib/api/client'

type Preference = { inApp: boolean; email: boolean }

export function NotificationPreferences({
  emailAddressSet,
}: {
  /**
   * `false` when the caller knows there is no contact address yet. Omitted
   * means "unknown" (the account menu does not fetch it), and the switch stays
   * clickable -- the API is what decides, and a queued email with no address
   * is simply never written.
   */
  emailAddressSet?: boolean
}) {
  const [preference, setPreference] = useState<Preference | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    void api.get<Preference>('/api/notifications/preferences').then((result) => {
      if (cancelled) return
      if (result.ok) setPreference(result.value)
      else setError(result.error.message)
    })
    return () => {
      cancelled = true
    }
  }, [])

  const update = async (patch: Partial<Preference>): Promise<void> => {
    if (saving) return
    setSaving(true)
    setError('')

    const result = await api.patch<Preference>('/api/notifications/preferences', patch)
    setSaving(false)

    if (result.ok) setPreference(result.value)
    else setError(result.error.message)
  }

  return (
    <div className="mt-4 border-t border-white/10 pt-3">
      <div className="font-display text-[9px] tracking-[0.2em] text-white/55">NOTIFICATIONS</div>

      {preference && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          <Toggle
            label="IN-APP"
            active={preference.inApp}
            onClick={() => void update({ inApp: !preference.inApp })}
          />
          <Toggle
            label="EMAIL"
            active={preference.email}
            disabled={emailAddressSet === false}
            onClick={() => void update({ email: !preference.email })}
          />
        </div>
      )}

      {emailAddressSet === false && (
        <p className="mt-2 font-data text-[10px] leading-relaxed text-banana-500">
          Add a contact email above before turning email notifications on.
        </p>
      )}

      <p className="mt-2 font-data text-[10px] leading-relaxed text-white/55">
        Email needs a contact address in settings, and is queued until delivery is enabled.
      </p>

      {error && <p className="mt-1.5 font-data text-[10px] leading-relaxed text-pink-500">{error}</p>}
    </div>
  )
}

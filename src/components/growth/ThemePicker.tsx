// F-107: the theme picker, with ownership shown honestly.
//
// Every theme is always listed. A premium one the profile does not own is
// LOCKED and clicking it starts a purchase (which creates a PENDING_PAYMENT
// record -- no payment is taken); one it owns looks and behaves exactly like a
// free theme. Hiding a locked theme would make the paid set invisible, and
// hiding an owned one would be a bug that takes somebody's purchase away.
//
// This is convenience, not the gate: migration 0026 refuses to save a premium
// theme without an OWNED row, so a crafted API call cannot skip it.

import { sheetTheme, type ThemeId } from '../../lib/sheet/appearance'
import type { ThemeOption } from '../../lib/growth/themes'

const money = (cents: number | null) =>
  cents === null ? '' : `$${(cents / 100).toFixed(2)}`

export function ThemePicker({
  options,
  value,
  onChange,
  onPurchase,
}: {
  options: ThemeOption[]
  value: ThemeId
  onChange: (theme: ThemeId) => void
  onPurchase: (theme: ThemeId) => void
}) {
  return (
    <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">
      {options.map((entry) => {
        const active = entry.id === value
        // Owned and free themes are usable; everything else (locked, pending,
        // or a lapsed purchase) is not, and clicking it can only start or
        // resume a purchase. Treating CANCELLED as selectable would let the
        // picker choose a theme the schema then refuses to save.
        const usable = entry.status === 'FREE' || entry.status === 'OWNED'
        const pending = entry.status === 'PENDING_PAYMENT'
        const owned = entry.status === 'OWNED'
        const accents = sheetTheme(entry.id).accents

        return (
          <button
            key={entry.id}
            type="button"
            aria-pressed={active}
            aria-label={
              usable
                ? `${entry.label} theme`
                : pending
                  ? `${entry.label} is pending payment.`
                  : `${entry.label} is locked, ${money(entry.priceCents)}. Buy it.`
            }
            onClick={() => (usable ? onChange(entry.id) : onPurchase(entry.id))}
            className={`cut-sm border p-2 text-left transition ${
              active
                ? 'border-aqua-500/45 bg-aqua-500/12'
                : usable
                  ? 'border-white/10 bg-black/30 hover:border-white/25'
                  : 'border-white/10 bg-black/20 opacity-70 hover:opacity-100'
            }`}
          >
            <span className="cut-sm flex h-6 overflow-hidden border border-white/10">
              {Object.values(accents).map((color) => (
                <span key={color} className="flex-1" style={{ background: color }} />
              ))}
            </span>

            <span className="mt-1.5 flex items-baseline justify-between gap-1">
              <span className="font-display text-[10px] tracking-[0.16em] text-white/80">
                {entry.label}
              </span>
              {entry.premium && (
                <span
                  className={`font-data text-[8px] tracking-[0.1em] ${
                    owned
                      ? 'text-aqua-500'
                      : pending
                        ? 'text-banana-500'
                        : 'text-white/45'
                  }`}
                >
                  {owned ? 'OWNED' : pending ? 'PENDING' : money(entry.priceCents)}
                </span>
              )}
            </span>
            <span className="block font-data text-[9px] leading-tight text-white/55">
              {usable ? entry.blurb : pending ? 'payment pending' : 'locked · buy to use'}
            </span>
          </button>
        )
      })}
    </div>
  )
}

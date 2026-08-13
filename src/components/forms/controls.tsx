// Form controls in the sheet's visual language — notched, mono, no rounded
// corners. The v1 GIF generator's inputs were soft and rounded; the knobs it
// exposed survive in BannerForm, the chrome does not.

import { useId, type ReactNode } from 'react'
import { ACCENT, type AccentName } from '../sheet/ui'

const INPUT_CLASS =
  'cut-sm w-full border border-white/12 bg-black/40 px-3 py-2 font-data text-[13px] text-white ' +
  'placeholder-white/25 outline-none transition focus:border-[var(--accent)] ' +
  'focus:shadow-[0_0_0_1px_var(--accent)]'

export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
}: {
  label: string
  hint?: string
  error?: string
  htmlFor?: string
  children: ReactNode
}) {
  return (
    <div>
      <label
        htmlFor={htmlFor}
        className="mb-1.5 flex items-baseline gap-2 font-display text-[10px] tracking-[0.2em] text-white/55"
      >
        {label}
        {hint && <span className="font-data tracking-normal text-white/30">{hint}</span>}
      </label>
      {children}
      {error && <p className="mt-1 font-data text-[10px] text-pink-500">{error}</p>}
    </div>
  )
}

export function TextInput({
  value,
  onChange,
  placeholder,
  maxLength,
  accent = 'lavender',
  id,
  autoFocus,
  inputMode,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength?: number
  accent?: AccentName
  id?: string
  autoFocus?: boolean
  inputMode?: 'text' | 'numeric'
}) {
  return (
    <input
      id={id}
      type="text"
      value={value}
      autoFocus={autoFocus}
      inputMode={inputMode}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
      className={INPUT_CLASS}
    />
  )
}

export function TextArea({
  value,
  onChange,
  placeholder,
  maxLength,
  rows = 3,
  accent = 'lavender',
  id,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  maxLength?: number
  rows?: number
  accent?: AccentName
  id?: string
}) {
  return (
    <textarea
      id={id}
      value={value}
      rows={rows}
      maxLength={maxLength}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
      className={`${INPUT_CLASS} resize-none leading-relaxed`}
    />
  )
}

/** Segmented control. Used wherever the option set is short and fixed. */
export function Choice<T extends string | number>({
  options,
  value,
  onChange,
  accent = 'aqua',
  columns,
}: {
  options: readonly { value: T; label: string }[]
  value: T
  onChange: (value: T) => void
  accent?: AccentName
  columns?: number
}) {
  return (
    <div
      className={columns ? 'grid gap-1.5' : 'flex flex-wrap gap-1.5'}
      style={columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined}
    >
      {options.map((option) => {
        const active = option.value === value
        return (
          <button
            key={String(option.value)}
            type="button"
            onClick={() => onChange(option.value)}
            style={
              active
                ? ({
                    color: ACCENT[accent],
                    borderColor: `color-mix(in srgb, ${ACCENT[accent]} 45%, transparent)`,
                    background: `color-mix(in srgb, ${ACCENT[accent]} 12%, transparent)`,
                  } as React.CSSProperties)
                : undefined
            }
            className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.16em] transition ${
              active
                ? ''
                : 'border-white/10 bg-black/30 text-white/45 hover:border-white/20 hover:text-white/75'
            }`}
          >
            {option.label}
          </button>
        )
      })}
    </div>
  )
}

export function Toggle({
  label,
  active,
  onClick,
  accent = 'aqua',
}: {
  label: string
  active: boolean
  onClick: () => void
  accent?: AccentName
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={
        active
          ? ({
              color: ACCENT[accent],
              borderColor: `color-mix(in srgb, ${ACCENT[accent]} 45%, transparent)`,
              background: `color-mix(in srgb, ${ACCENT[accent]} 12%, transparent)`,
            } as React.CSSProperties)
          : undefined
      }
      className={`cut-sm border px-3 py-1.5 font-display text-[10px] tracking-[0.16em] transition ${
        active ? '' : 'border-white/10 bg-black/30 text-white/45 hover:text-white/75'
      }`}
    >
      {label}
    </button>
  )
}

export function Slider({
  value,
  onChange,
  min,
  max,
  step = 1,
  suffix = '',
  accent = 'aqua',
}: {
  value: number
  onChange: (value: number) => void
  min: number
  max: number
  step?: number
  suffix?: string
  accent?: AccentName
}) {
  return (
    <div className="flex items-center gap-3">
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ accentColor: ACCENT[accent] }}
        className="h-1 flex-1 cursor-pointer appearance-none bg-white/12"
      />
      <span className="w-12 shrink-0 text-right font-data text-[11px] text-white/60">
        {value}
        {suffix}
      </span>
    </div>
  )
}

export function ColorField({
  value,
  onChange,
  presets,
  accent = 'lavender',
}: {
  value: string
  onChange: (value: string) => void
  presets?: readonly { name: string; value: string }[]
  accent?: AccentName
}) {
  const id = useId()

  return (
    <div className="space-y-2">
      {presets && (
        <div className="flex flex-wrap gap-1.5">
          {presets.map((preset) => (
            <button
              key={preset.value}
              type="button"
              title={preset.name}
              onClick={() => onChange(preset.value)}
              style={{ background: preset.value }}
              className={`cut-sm h-6 w-6 border transition ${
                value.toLowerCase() === preset.value.toLowerCase()
                  ? 'border-white scale-110'
                  : 'border-white/15 hover:border-white/50'
              }`}
            />
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <input
          id={id}
          type="color"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="h-8 w-10 shrink-0 cursor-pointer border border-white/12 bg-black/40 p-0.5"
        />
        <input
          type="text"
          value={value}
          maxLength={7}
          onChange={(event) => onChange(event.target.value)}
          style={{ '--accent': ACCENT[accent] } as React.CSSProperties}
          className={INPUT_CLASS}
        />
      </div>
    </div>
  )
}

/** Primary action. The gradient is reserved for the one button that commits. */
export function PrimaryButton({
  children,
  onClick,
  disabled,
  type = 'button',
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  type?: 'button' | 'submit'
  className?: string
}) {
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`cut-sm flex items-center justify-center gap-2 bg-gradient-to-r from-aqua-500 via-sky-500 to-lavender-500 px-5 py-2.5 font-display text-[11px] font-semibold tracking-[0.2em] text-black transition enabled:hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-35 ${className}`}
    >
      {children}
    </button>
  )
}

export function SecondaryButton({
  children,
  onClick,
  disabled,
  className = '',
}: {
  children: ReactNode
  onClick?: () => void
  disabled?: boolean
  className?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`cut-sm slab flex items-center justify-center gap-2 px-4 py-2.5 font-display text-[11px] tracking-[0.2em] text-white/65 transition enabled:hover:text-white disabled:cursor-not-allowed disabled:opacity-35 ${className}`}
    >
      {children}
    </button>
  )
}

/** Panel-level failure — the API said no and it was not about one field. */
export function FormError({ message }: { message: string }) {
  return (
    <div className="cut-sm border border-pink-500/35 bg-pink-500/8 px-3 py-2 font-data text-[11px] text-pink-500">
      {message}
    </div>
  )
}

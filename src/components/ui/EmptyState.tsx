// "Nothing here" with the way forward (X-132).
//
// An empty state that only says "no results" is a dead end. The point of this
// one is the `action`: every caller has to name what a person can do next, and
// a caller with genuinely nothing to offer simply omits it.
//
// Deliberately quiet: no border, no card. It usually sits inside a panel that
// already has both, and a box inside a box reads as an error.

import type { ComponentType, ReactNode } from 'react'
import { ArrowRight } from '../icons'

type IconComponent = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>

export type EmptyAction = {
  label: string
  /** An action is a link when it leaves the surface, a button when it does not. */
  href?: string
  onClick?: () => void
}

export function EmptyState({
  icon: Icon,
  title,
  children,
  action,
  className = '',
}: {
  icon?: IconComponent
  /** Short, uppercase-ish line. The one thing this state is about. */
  title: string
  /** One or two sentences: why it is empty, or what will fill it. */
  children?: ReactNode
  /** What to do next. Omitted only when there is honestly nothing. */
  action?: EmptyAction
  className?: string
}) {
  return (
    <div
      className={`flex flex-col items-center gap-2 px-6 py-10 text-center ${className}`}
    >
      {Icon && <Icon className="h-5 w-5 text-white/25" aria-hidden />}
      <p className="font-display text-[10px] tracking-[0.18em] text-white/55">{title}</p>
      {children && (
        <div className="max-w-[20rem] font-data text-[10px] leading-relaxed text-white/55">
          {children}
        </div>
      )}
      {action &&
        (action.href ? (
          <a
            href={action.href}
            className="cut-sm mt-1 inline-flex min-h-11 items-center gap-1.5 border border-aqua-500/35 bg-aqua-500/8 px-3 font-display text-[9px] tracking-[0.18em] text-aqua-500 transition hover:bg-aqua-500/15"
          >
            {action.label} <ArrowRight className="h-3 w-3" />
          </a>
        ) : (
          <button
            type="button"
            onClick={action.onClick}
            className="cut-sm mt-1 inline-flex min-h-11 items-center gap-1.5 border border-aqua-500/35 bg-aqua-500/8 px-3 font-display text-[9px] tracking-[0.18em] text-aqua-500 transition hover:bg-aqua-500/15"
          >
            {action.label} <ArrowRight className="h-3 w-3" />
          </button>
        ))}
    </div>
  )
}

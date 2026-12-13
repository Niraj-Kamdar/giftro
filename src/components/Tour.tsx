// F-142: a first-time tour of the editor.
//
// Simple step cards rather than a spotlight library: each step names a tab,
// the editor highlights it, and the card explains what it is for. Dismissing
// or finishing writes one bit to localStorage, so it does not come back.
//
// Wallet-free and dependency-free, like every other island in this directory.

import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, X } from './icons'
import {
  EDITOR_TOUR_STEPS,
  hasSeenTour,
  markTourSeen,
  type TourStep,
  type TourStorage,
} from '../lib/tour'

function browserStorage(): TourStorage | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null
  }
}

export function Tour({
  steps = EDITOR_TOUR_STEPS,
  storage,
  onStep,
  onDone,
}: {
  steps?: readonly TourStep[]
  /** Injected by tests; the browser uses localStorage. */
  storage?: TourStorage | null
  /** Fires with the current step so the editor can highlight its tab. */
  onStep?: (step: TourStep | null) => void
  onDone?: () => void
}) {
  // Lazy, not in an effect: the editor is client:only, so there is no server
  // render to mismatch, and reading storage in an effect would flash the card
  // for returning visitors.
  const [visible, setVisible] = useState(
    () => steps.length > 0 && !hasSeenTour(storage === undefined ? browserStorage() : storage),
  )
  const [index, setIndex] = useState(0)

  const step = visible ? steps[index] : undefined

  useEffect(() => {
    onStep?.(step ?? null)
  }, [step, onStep])

  if (!step) return null

  const finish = () => {
    markTourSeen(storage === undefined ? browserStorage() : storage)
    setVisible(false)
    onDone?.()
  }

  const next = () => {
    if (index + 1 >= steps.length) finish()
    else setIndex(index + 1)
  }

  return (
    <section
      aria-label="Editor tour"
      className="cut mb-6 border border-aqua-500/25 bg-[#05050b]/80 p-4 backdrop-blur-sm"
    >
      <div className="flex items-center gap-2">
        <span className="font-display text-[9px] tracking-[0.22em] text-aqua-500">
          FIRST LOOK
        </span>
        <span className="font-data text-[9px] text-white/35">
          {index + 1} / {steps.length}
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={finish}
          aria-label="Dismiss the tour"
          className="flex min-h-11 min-w-11 items-center justify-center text-white/45 transition hover:text-white"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

      <h2 className="mt-1 font-display text-sm font-bold tracking-tight text-white">
        {step.title}
      </h2>
      <p className="mt-1 max-w-prose font-data text-[11px] leading-relaxed text-white/55">
        {step.body}
      </p>

      <div className="mt-3 flex items-center gap-2">
        <button
          type="button"
          onClick={finish}
          className="min-h-11 px-1 font-display text-[10px] tracking-[0.18em] text-white/45 transition hover:text-white"
        >
          SKIP
        </button>
        <span className="flex-1" />
        {index > 0 && (
          <button
            type="button"
            onClick={() => setIndex(index - 1)}
            className="cut-sm flex min-h-11 items-center gap-1.5 border border-white/10 bg-black/30 px-3 font-display text-[10px] tracking-[0.18em] text-white/65 transition hover:text-white"
          >
            <ArrowLeft className="h-3 w-3" /> BACK
          </button>
        )}
        <button
          type="button"
          onClick={next}
          className="cut-sm flex min-h-11 items-center gap-1.5 border border-aqua-500/40 bg-aqua-500/10 px-3 font-display text-[10px] tracking-[0.18em] text-aqua-500 transition hover:bg-aqua-500/20"
        >
          {index + 1 >= steps.length ? (
            <>
              <Check className="h-3 w-3" /> GOT IT
            </>
          ) : (
            <>
              NEXT <ArrowRight className="h-3 w-3" />
            </>
          )}
        </button>
      </div>
    </section>
  )
}

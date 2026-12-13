// Casting one vote: who, which way, how much.
//
// The weight field is the only number, and it is bounded twice -- by the
// remaining budget and by the per-target cap -- both enforced by the API. The
// form's job is to make those bounds visible before somebody types past them.

import { useState } from 'react'
import { api } from '../../lib/api/client'
import { Choice, Field, PrimaryButton, TextInput } from '../forms/controls'
import { AlertTriangle, ArrowUpRight, Loader2 } from '../icons'
import type { BudgetView, Limits } from './types'

export function VoteForm({
  budget,
  limits,
  disabled,
  onVoted,
}: {
  budget: BudgetView | null
  limits: Limits
  disabled: boolean
  onVoted: () => void
}) {
  const [handle, setHandle] = useState('')
  const [direction, setDirection] = useState<'UP' | 'DOWN'>('UP')
  const [weight, setWeight] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [done, setDone] = useState('')

  const remaining = budget?.remaining ?? 0
  const max = Math.min(remaining, limits.maxWeightPerTarget)
  const parsed = Number.parseInt(weight, 10)
  const effective = Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, max) : max

  const submit = async () => {
    setBusy(true)
    setError('')
    setDone('')
    const result = await api.post<{ vote: { weight: number; targetHandle: string } }>(
      '/api/vouch/vote',
      { handle, direction, ...(weight ? { weight: effective } : {}) },
    )
    setBusy(false)
    if (!result.ok) {
      setError(result.error.message)
      return
    }
    setDone(`${result.value.vote.weight} VOTEs ${direction} on @${result.value.vote.targetHandle}`)
    setHandle('')
    setWeight('')
    onVoted()
  }

  if (disabled) {
    return (
      <p className="cut-sm border border-white/10 bg-black/30 px-4 py-3 font-data text-[11px] text-white/40">
        Voting opens when a cycle is live and you have VOTEs to spend.
      </p>
    )
  }

  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto]">
        <Field label="WHO" hint="another profile's handle">
          <TextInput value={handle} onChange={setHandle} placeholder="niraj" maxLength={32} />
        </Field>
        <Field label="WHICH WAY">
          <Choice
            options={[
              { value: 'UP', label: 'UP' },
              { value: 'DOWN', label: 'DOWN' },
            ]}
            value={direction}
            onChange={setDirection}
            accent={direction === 'UP' ? 'aqua' : 'pink'}
          />
        </Field>
      </div>

      <Field label="WEIGHT" hint={`optional · max ${max} here · ${remaining} left this cycle`}>
        <TextInput
          value={weight}
          onChange={setWeight}
          placeholder={String(max)}
          inputMode="numeric"
          maxLength={6}
        />
      </Field>

      <p className="font-data text-[10px] leading-relaxed text-white/35">
        One vote per target per cycle. Your weight is capped at {limits.maxWeightPerTarget} per
        target, and you can never vote on yourself. Votes are final for the cycle.
      </p>

      {error && (
        <p className="flex items-center gap-2 font-data text-[11px] text-pink-500">
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" /> {error}
        </p>
      )}
      {done && <p className="font-data text-[11px] text-aqua-500">{done}</p>}

      <PrimaryButton onClick={submit} disabled={busy || !handle.trim() || effective <= 0}>
        {busy ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" /> CASTING
          </>
        ) : (
          <>
            <ArrowUpRight className="h-3.5 w-3.5" /> CAST {effective} {direction}
          </>
        )}
      </PrimaryButton>
    </div>
  )
}

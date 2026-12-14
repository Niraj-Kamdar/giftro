// The toast contract, kept out of the component file: `Toast.tsx` exports
// components only, which is what fast refresh needs, and the hook lives here.

import { createContext, useContext } from 'react'

export type ToastTone = 'info' | 'success' | 'error'

export type ToastItem = {
  id: number
  message: string
  tone: ToastTone
}

export type PushToast = (message: string, tone?: ToastTone) => void

export const ToastContext = createContext<PushToast | null>(null)

const noop: PushToast = () => {}

/** The nearest provider's push, or a no-op when this island has no viewport. */
export function useToast(): PushToast {
  return useContext(ToastContext) ?? noop
}

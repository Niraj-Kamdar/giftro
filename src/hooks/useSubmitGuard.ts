import { useCallback, useRef } from 'react'

/**
 * Runs at most one submission at a time.
 *
 * A button's `disabled` state is a render behind: two events can arrive before
 * React re-renders with it set. The ref is not -- it is written synchronously by
 * the first call -- so this is what actually stops a double click from creating
 * two quests or sending the same save twice.
 *
 * The ignored call resolves to `undefined`; callers that care about the result
 * treat that as "nothing happened", which is exactly what it is.
 */
export function useSubmitGuard(): <T>(work: () => Promise<T>) => Promise<T | undefined> {
  const inFlight = useRef(false)

  return useCallback(async <T,>(work: () => Promise<T>): Promise<T | undefined> => {
    if (inFlight.current) return undefined
    inFlight.current = true
    try {
      return await work()
    } finally {
      inFlight.current = false
    }
  }, [])
}

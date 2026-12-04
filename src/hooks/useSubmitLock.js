import { useRef, useState, useCallback } from 'react'

/**
 * Trava síncrona anti-duplo-clique (ref + estado) para formulários e mutações.
 * Evita disparos duplicados mesmo em cliques no mesmo milissegundo.
 */
export function useSubmitLock() {
  const lockRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)

  const run = useCallback(async (fn) => {
    if (lockRef.current) return undefined
    lockRef.current = true
    setSubmitting(true)
    try {
      return await fn()
    } finally {
      lockRef.current = false
      setSubmitting(false)
    }
  }, [])

  return { submitting, run }
}

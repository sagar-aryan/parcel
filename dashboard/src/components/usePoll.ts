import { useEffect, useState, useCallback } from 'react'

/** Poll an async fn every `ms`, exposing data/error/loading + manual refresh. */
export function usePoll<T>(fn: () => Promise<T>, ms = 4000) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  const run = useCallback(async () => {
    try {
      const d = await fn()
      setData(d)
      setError(null)
    } catch (e: any) {
      setError(e.message || String(e))
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    run()
    if (ms <= 0) return
    const id = setInterval(run, ms)
    return () => clearInterval(id)
  }, [run, ms])

  return { data, error, loading, refresh: run }
}

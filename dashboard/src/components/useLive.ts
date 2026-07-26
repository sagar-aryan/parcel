import { useEffect, useState, useCallback, useRef } from 'react'
import { supabase } from '../supabase'

/**
 * Fetch once, then re-run `fn` whenever any of `tables` changes via Supabase
 * Realtime (websocket push) — so the UI updates the instant the Pi mirrors new
 * data up, with no polling lag. A slow safety poll covers any missed event or a
 * dropped socket. Drop-in replacement for usePoll.
 */
export function useLive<T>(
  fn: () => Promise<T>,
  tables: string[],
  safetyMs = 20000,
  deps: unknown[] = [],
) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const fnRef = useRef(fn)
  fnRef.current = fn
  const chName = useRef('live-' + Math.random().toString(36).slice(2)).current

  const run = useCallback(async () => {
    try {
      const d = await fnRef.current()
      setData(d)
      setError(null)
    } catch (e: any) {
      setError(e.message || String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  const key = tables.join(',')
  const depKey = JSON.stringify(deps)
  useEffect(() => {
    run()
    const ch = supabase.channel(chName)
    for (const t of key.split(',')) {
      ch.on('postgres_changes', { event: '*', schema: 'public', table: t }, () => run())
    }
    ch.subscribe()
    const id = safetyMs > 0 ? window.setInterval(run, safetyMs) : 0
    return () => {
      supabase.removeChannel(ch)
      if (id) window.clearInterval(id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run, key, safetyMs, depKey])

  return { data, error, loading, refresh: run }
}

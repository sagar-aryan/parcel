import { useEffect, useState, useCallback, useRef } from 'react'
import { supabase } from '../supabase'

/** djb2 — enough to tell two query functions apart, not a security hash. */
function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (((h << 5) + h) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

// Bumped when the cache key scheme changes, so entries written by an older
// scheme are ignored rather than misread. v1 keyed on the table alone, which
// collided whenever two hooks read the same table (photos list vs photo count)
// and handed one hook the other's data.
const CACHE_PREFIX = 'plv2:'

let purged = false
function purgeLegacy() {
  if (purged) return
  purged = true
  try {
    Object.keys(localStorage)
      .filter((k) => k.startsWith('live:'))
      .forEach((k) => localStorage.removeItem(k))
  } catch {
    /* best effort */
  }
}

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

  // Last-known data survives a reload with no network, so the installed app
  // opens showing real content instead of an error screen. Only a fallback —
  // a successful fetch always wins.
  //
  // The key must identify the QUERY, not just the table: two hooks reading the
  // same table return different shapes (a list of photos vs a count of them),
  // and sharing a key fed one hook the other's data. Hashing the function's
  // source separates them, while two genuinely identical queries still share.
  const fnKey = useRef(hash(String(fn))).current
  const cacheKey = CACHE_PREFIX + tables.join(',') + ':' + fnKey + ':' + JSON.stringify(deps)

  const run = useCallback(async () => {
    try {
      const d = await fnRef.current()
      setData(d)
      setError(null)
      try {
        localStorage.setItem(cacheKey, JSON.stringify(d))
      } catch {
        /* quota or private mode — caching is best-effort */
      }
    } catch (e: any) {
      setError(e.message || String(e))
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey])

  // Hydrate on first mount so there is no blank flash offline.
  useEffect(() => {
    purgeLegacy()
    if (data !== null) return
    try {
      const raw = localStorage.getItem(cacheKey)
      if (raw) setData(JSON.parse(raw) as T)
    } catch {
      localStorage.removeItem(cacheKey)   // corrupt entry: drop it, don't retry
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cacheKey])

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

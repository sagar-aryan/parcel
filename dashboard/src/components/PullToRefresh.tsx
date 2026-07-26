import { ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { IconRefresh } from './Icons'

const THRESHOLD = 70
const MAX = 110

/** Pull-to-refresh for the installed app.
 *  Only engages when the page is already scrolled to the top and the gesture
 *  is clearly vertical, so it never fights a horizontal swipe or a normal
 *  scroll. Desktop (no touch) is unaffected. */
export default function PullToRefresh({
  onRefresh,
  children,
}: {
  onRefresh: () => Promise<unknown> | unknown
  children: ReactNode
}) {
  const [pull, setPull] = useState(0)
  const [busy, setBusy] = useState(false)
  const start = useRef<{ x: number; y: number } | null>(null)
  const active = useRef(false)

  const onStart = useCallback((e: TouchEvent) => {
    if (busy || window.scrollY > 0) return
    const t = e.touches[0]
    start.current = { x: t.clientX, y: t.clientY }
    active.current = false
  }, [busy])

  const onMove = useCallback((e: TouchEvent) => {
    if (!start.current || busy) return
    const t = e.touches[0]
    const dy = t.clientY - start.current.y
    const dx = t.clientX - start.current.x
    if (dy <= 0 || window.scrollY > 0) {
      start.current = null
      setPull(0)
      return
    }
    // Require a mostly-vertical gesture before claiming it.
    if (!active.current) {
      if (Math.abs(dx) > Math.abs(dy)) {
        start.current = null
        return
      }
      if (dy < 8) return
      active.current = true
    }
    // Resistance: the further you pull, the slower it moves.
    setPull(Math.min(MAX, dy * 0.5))
  }, [busy])

  const onEnd = useCallback(async () => {
    if (!start.current) return
    start.current = null
    if (!active.current) return
    active.current = false
    if (pull >= THRESHOLD) {
      setBusy(true)
      setPull(THRESHOLD)
      try {
        await onRefresh()
      } finally {
        setBusy(false)
        setPull(0)
      }
    } else {
      setPull(0)
    }
  }, [pull, onRefresh])

  useEffect(() => {
    document.addEventListener('touchstart', onStart, { passive: true })
    document.addEventListener('touchmove', onMove, { passive: true })
    document.addEventListener('touchend', onEnd)
    document.addEventListener('touchcancel', onEnd)
    return () => {
      document.removeEventListener('touchstart', onStart)
      document.removeEventListener('touchmove', onMove)
      document.removeEventListener('touchend', onEnd)
      document.removeEventListener('touchcancel', onEnd)
    }
  }, [onStart, onMove, onEnd])

  const ready = pull >= THRESHOLD

  return (
    <>
      <div className="ptr" style={{ height: pull }} aria-hidden={pull === 0}>
        {pull > 6 && (
          <IconRefresh
            s={20}
            className={busy ? 'spin' : undefined}
            // rotate as you pull, so it feels connected to the gesture
          />
        )}
      </div>
      <div
        style={{
          transform: pull ? `translateY(${pull * 0.15}px)` : undefined,
          transition: pull ? undefined : 'transform .18s ease',
        }}
      >
        {children}
      </div>
      <span className="sr-only" role="status">
        {busy ? 'Refreshing' : ready ? 'Release to refresh' : ''}
      </span>
    </>
  )
}

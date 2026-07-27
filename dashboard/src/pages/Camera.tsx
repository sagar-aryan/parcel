import { useEffect, useRef, useState } from 'react'
import { IconCamera, IconRefresh } from '../components/Icons'
import { api } from '../api'
import { useLive } from '../components/useLive'
import { whep, WhepStatus, WhepView } from '../components/whep'

const CAM_BASE: string = (import.meta as any).env?.VITE_CAMERA_BASE || ''

/** 'sd' plays the camNlo 360p sub-streams (~0.3 Mbit/s each), sized to fit the
 *  locker's ~1 Mbit/s uplink with both cameras open. 'hd' plays the full 720p
 *  streams (~1.5 Mbit/s each) — fine on the locker's own LAN, but remotely
 *  they exceed the uplink and will stall. */
type Quality = 'sd' | 'hd'
const QKEY = 'camq'

// Survives route changes so a revisit renders the players immediately instead
// of blocking on a Supabase round-trip; refreshed in the background each visit.
let cachedIce: RTCIceServer[] | null = null

/** Thin view over a manager session: the RTCPeerConnection lives in whep.ts
 *  and keeps streaming across navigation; this component only attaches the
 *  <video> element and mirrors status. */
function WhepPlayer({ path, label, ice }: { path: string; label: string; ice: RTCIceServer[] }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState<WhepStatus>('connecting')

  useEffect(() => {
    const onView = (v: WhepView) => {
      setStatus(v.status)
      const el = videoRef.current
      if (el && v.stream && el.srcObject !== v.stream) {
        el.srcObject = v.stream
        el.play().catch(() => {})
      }
    }
    whep.acquire(path, ice, onView)
    return () => whep.release(path, onView)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path])

  const dot = status === 'live' ? 'green' : status === 'error' ? 'red' : 'amber'
  const text =
    status === 'live' ? 'LIVE' : status === 'retrying' ? 'reconnecting…' : status === 'error' ? 'offline' : 'connecting…'

  return (
    <div className="cam-tile">
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
      <div className="cam-badge">
        <span className={`led ${dot}`} />
        {label} · {text}
      </div>
      {status !== 'live' && (
        <button
          className="icon-btn"
          onClick={() => whep.retry(path)}
          aria-label="Retry"
          style={{ position: 'absolute', top: 8, right: 8, color: '#fff' }}
        >
          <IconRefresh s={18} className={status === 'retrying' ? 'spin' : undefined} />
        </button>
      )}
    </div>
  )
}

export default function Camera() {
  // Don't open peer connections to a locker that isn't there. Without this the
  // players sit in an endless connect/backoff loop against a dead host, which
  // just burns battery and shows a misleading "connecting…" forever.
  const health = useLive(() => api.health(), ['device_state'])
  const offline = !!health.data?.offline

  const [ice, setIce] = useState<RTCIceServer[] | null>(cachedIce)
  const [q, setQ] = useState<Quality>(() => (localStorage.getItem(QKEY) === 'hd' ? 'hd' : 'sd'))

  useEffect(() => {
    if (offline) return
    let dead = false
    api
      .iceServers()
      .then((s) => {
        cachedIce = s
        if (!dead) setIce(s)
      })
      .catch(() => {
        if (!dead && !cachedIce) setIce([{ urls: 'stun:stun.l.google.com:19302' }])
      })
    return () => {
      dead = true
    }
  }, [offline])

  const path = (p: string) => (q === 'hd' ? p : `${p}lo`)

  const setQuality = (next: Quality) => {
    if (next === q) return
    // Kill the outgoing pair NOW: the keep-alive grace would otherwise stream
    // both qualities side by side for a minute, which drowns the thin uplink.
    whep.drop(path('cam0'))
    whep.drop(path('cam1'))
    localStorage.setItem(QKEY, next)
    setQ(next)
  }

  return (
    <div>
      <h1 className="page-title">Live Camera</h1>
      <p className="page-sub">Realtime WebRTC view from both cameras.</p>

      {offline ? (
        <div className="card">
          <div className="empty">
            <div className="empty-ico"><IconCamera s={30} /></div>
            <div style={{ fontWeight: 600, color: 'var(--ink)' }}>Locker offline</div>
            <div style={{ marginTop: 4 }}>
              The cameras will appear here once the locker is back online.
            </div>
          </div>
        </div>
      ) : CAM_BASE ? (
        !ice ? (
          <div className="cam-grid">
            <div className="cam-tile" />
            <div className="cam-tile" />
          </div>
        ) : (
          <>
            <div className="spread" style={{ marginBottom: 10, alignItems: 'center' }}>
              <span className="muted" style={{ fontSize: 12.5 }}>
                HD needs a fast locker connection — use Smooth when away.
              </span>
              <div className="row" style={{ gap: 6 }}>
                <button className={`btn sm ${q === 'sd' ? '' : 'soft'}`} onClick={() => setQuality('sd')}>
                  Smooth
                </button>
                <button className={`btn sm ${q === 'hd' ? '' : 'soft'}`} onClick={() => setQuality('hd')}>
                  HD
                </button>
              </div>
            </div>
            <div className="cam-grid">
              <WhepPlayer key={path('cam0')} path={path('cam0')} label="Cam 0" ice={ice} />
              <WhepPlayer key={path('cam1')} path={path('cam1')} label="Cam 1" ice={ice} />
            </div>
          </>
        )
      ) : (
        <div className="card">
          <div className="empty">
            <div className="empty-ico"><IconCamera s={30} /></div>
            Live stream not configured. Set <code className="mono">VITE_CAMERA_BASE</code> in the
            Vercel environment and redeploy.
          </div>
        </div>
      )}
    </div>
  )
}

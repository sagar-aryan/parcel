import { useEffect, useRef, useState, useCallback } from 'react'
import { IconCamera, IconRefresh } from '../components/Icons'
import { api } from '../api'
import { useLive } from '../components/useLive'

const CAM_BASE: string = (import.meta as any).env?.VITE_CAMERA_BASE || ''

type Status = 'connecting' | 'live' | 'retrying' | 'error'

/** WHEP (WebRTC-HTTP Egress Protocol) client for MediaMTX.
 *
 *  Beyond the basic SDP exchange this handles the two things that make a naive
 *  player feel broken:
 *    - it reconnects by itself (backoff) when the peer connection fails, the
 *      tab returns from the background, or the network flaps;
 *    - a watchdog restarts the stream if bytes stop arriving while the
 *      connection still claims to be "connected" (a silent freeze). */
/** Resolve once ICE gathering completes, or after `capMs`, whichever is first.
 *  An unreachable TURN server can leave gathering pending for a long time, and
 *  posting a partial candidate list beats never posting the offer at all. */
function waitForIce(pc: RTCPeerConnection, capMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      pc.removeEventListener('icegatheringstatechange', onChange)
      clearTimeout(timer)
      resolve()
    }
    const onChange = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
    const timer = setTimeout(finish, capMs)
    pc.addEventListener('icegatheringstatechange', onChange)
  })
}

function WhepPlayer({
  path,
  label,
  iceServers,
}: {
  path: string
  label: string
  iceServers: RTCIceServer[]
}) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pcRef = useRef<RTCPeerConnection | null>(null)
  const resourceRef = useRef<string | null>(null)
  const retryRef = useRef(0)
  const timerRef = useRef<number | undefined>(undefined)
  const deadRef = useRef(false)
  const [status, setStatus] = useState<Status>('connecting')

  const teardown = useCallback(() => {
    if (timerRef.current) window.clearTimeout(timerRef.current)
    if (resourceRef.current) {
      const url = resourceRef.current.startsWith('http')
        ? resourceRef.current
        : `${CAM_BASE}${resourceRef.current}`
      // Tell MediaMTX to drop the session so it can close the encoder promptly.
      fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {})
      resourceRef.current = null
    }
    pcRef.current?.close()
    pcRef.current = null
  }, [])

  const connect = useCallback(async () => {
    if (deadRef.current) return
    teardown()
    setStatus(retryRef.current > 0 ? 'retrying' : 'connecting')

    const pc = new RTCPeerConnection({
      // TURN relay included when the Pi has published credentials — required
      // whenever the viewer is not on the locker's own LAN.
      iceServers,
      // Pre-gather a few candidates so the offer is ready sooner.
      iceCandidatePoolSize: 4,
    })
    pcRef.current = pc
    // Video only — the webcams carry no audio, and asking for an audio track
    // just adds negotiation the server has to refuse.
    pc.addTransceiver('video', { direction: 'recvonly' })

    pc.ontrack = (e) => {
      if (videoRef.current && e.streams[0]) {
        videoRef.current.srcObject = e.streams[0]
        videoRef.current.play().catch(() => {})
      }
    }

    pc.onconnectionstatechange = () => {
      if (deadRef.current) return
      const s = pc.connectionState
      if (s === 'connected') {
        retryRef.current = 0
        setStatus('live')
      } else if (s === 'failed' || s === 'disconnected' || s === 'closed') {
        scheduleRetry()
      }
    }

    try {
      await pc.setLocalDescription(await pc.createOffer())
      // MediaMTX's WHEP is offer/answer only — there is no trickle path back to
      // it, so any candidate missing from THIS post is never learned. Sending
      // straight after setLocalDescription shipped an offer with no candidates
      // at all, leaving the server nothing to send to: our TURN relay went
      // unused and the only route left was the server's srflx address, which a
      // non-full-cone router drops. Waiting for gathering restores the direct
      // (lower latency) pairs instead of forcing everything through the relay.
      await waitForIce(pc, 2500)
      if (deadRef.current) return

      const res = await fetch(`${CAM_BASE}/${path}/whep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body: pc.localDescription!.sdp,   // now carries the gathered candidates
      })
      if (!res.ok) throw new Error(`WHEP ${res.status}`)
      resourceRef.current = res.headers.get('Location')
      const answer = await res.text()
      if (deadRef.current) return
      await pc.setRemoteDescription({ type: 'answer', sdp: answer })
    } catch (err) {
      console.warn('WHEP', path, err)
      scheduleRetry()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, teardown, iceServers])

  const scheduleRetry = useCallback(() => {
    if (deadRef.current) return
    if (timerRef.current) window.clearTimeout(timerRef.current)
    const n = Math.min(retryRef.current++, 4)
    const delay = Math.min(1000 * 2 ** n, 10000)
    setStatus('retrying')
    timerRef.current = window.setTimeout(connect, delay)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connect])

  // Watchdog: if the connection says "connected" but no bytes arrive for ~8s,
  // the stream has silently frozen — restart it.
  useEffect(() => {
    let last = 0
    let stalls = 0
    const id = window.setInterval(async () => {
      const pc = pcRef.current
      if (!pc || pc.connectionState !== 'connected') return
      try {
        const stats = await pc.getStats()
        let bytes = 0
        stats.forEach((r: any) => {
          if (r.type === 'inbound-rtp' && r.kind === 'video') bytes = r.bytesReceived || 0
        })
        if (bytes > 0 && bytes === last) {
          if (++stalls >= 4) {
            stalls = 0
            retryRef.current = 0
            connect()
          }
        } else {
          stalls = 0
        }
        last = bytes
      } catch {
        /* stats unavailable — ignore */
      }
    }, 2000)
    return () => window.clearInterval(id)
  }, [connect])

  // Mobile browsers suspend WebRTC in background tabs; reconnect on return.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible') return
      const pc = pcRef.current
      if (!pc || pc.connectionState !== 'connected') {
        retryRef.current = 0
        connect()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onVisible)
    }
  }, [connect])

  useEffect(() => {
    deadRef.current = false
    connect()
    return () => {
      deadRef.current = true
      teardown()
    }
  }, [connect, teardown])

  const manual = () => {
    retryRef.current = 0
    connect()
  }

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
          onClick={manual}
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

  // Resolve ICE servers before opening any peer connection, so the very first
  // attempt already carries the TURN relay instead of failing and retrying.
  const [ice, setIce] = useState<RTCIceServer[] | null>(null)
  useEffect(() => {
    if (offline) return
    let dead = false
    api
      .iceServers()
      .then((s) => !dead && setIce(s))
      .catch(() => !dead && setIce([{ urls: 'stun:stun.l.google.com:19302' }]))
    return () => {
      dead = true
    }
  }, [offline])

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
          <div className="cam-grid">
            <WhepPlayer path="cam0" label="Cam 0" iceServers={ice} />
            <WhepPlayer path="cam1" label="Cam 1" iceServers={ice} />
          </div>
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

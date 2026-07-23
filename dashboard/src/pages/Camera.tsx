import { useEffect, useRef, useState } from 'react'

const CAM_BASE: string = (import.meta as any).env?.VITE_CAMERA_BASE || ''

type Status = 'connecting' | 'live' | 'error'

/** Minimal WHEP (WebRTC-HTTP Egress Protocol) client for MediaMTX.
 *  Creates a recvonly PeerConnection, POSTs the SDP offer to the WHEP
 *  endpoint, and applies the answer. A plain <video src> can't do this —
 *  WHEP is an SDP offer/answer exchange, not a media URL. */
function WhepPlayer({ path, label }: { path: string; label: string }) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const [status, setStatus] = useState<Status>('connecting')

  useEffect(() => {
    let pc: RTCPeerConnection | null = null
    let resource: string | null = null
    let cancelled = false

    async function start() {
      setStatus('connecting')
      pc = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      })
      pc.addTransceiver('video', { direction: 'recvonly' })
      pc.addTransceiver('audio', { direction: 'recvonly' })

      pc.ontrack = (e) => {
        if (videoRef.current && e.streams[0]) {
          videoRef.current.srcObject = e.streams[0]
        }
      }
      pc.onconnectionstatechange = () => {
        if (!pc) return
        if (pc.connectionState === 'connected') setStatus('live')
        else if (['failed', 'disconnected', 'closed'].includes(pc.connectionState))
          setStatus('error')
      }

      try {
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        const res = await fetch(`${CAM_BASE}/${path}/whep`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body: offer.sdp,
        })
        if (!res.ok) throw new Error(`WHEP ${res.status}`)
        resource = res.headers.get('Location')
        const answer = await res.text()
        if (cancelled) return
        await pc.setRemoteDescription({ type: 'answer', sdp: answer })
      } catch (err) {
        console.error('WHEP', path, err)
        setStatus('error')
      }
    }

    start()
    return () => {
      cancelled = true
      // Best-effort tell MediaMTX to tear down the session.
      if (resource) {
        const url = resource.startsWith('http') ? resource : `${CAM_BASE}${resource}`
        fetch(url, { method: 'DELETE' }).catch(() => {})
      }
      pc?.close()
    }
  }, [path])

  return (
    <div className="cam-tile" style={{ position: 'relative', padding: 0, overflow: 'hidden' }}>
      <video
        ref={videoRef}
        autoPlay
        muted
        playsInline
        style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
      />
      <div className="cam-badge">
        <span className={`led ${status === 'live' ? 'green' : status === 'error' ? 'red' : 'amber'}`} />
        {label} · {status === 'live' ? 'LIVE' : status === 'error' ? 'offline' : 'connecting…'}
      </div>
    </div>
  )
}

export default function Camera() {
  return (
    <div>
      <h1 className="page-title">Live Camera</h1>
      <p className="page-sub">Realtime WebRTC view from the two USB webcams on the Pi.</p>

      {CAM_BASE ? (
        <div className="cam-grid">
          <WhepPlayer path="cam0" label="CAM 0" />
          <WhepPlayer path="cam1" label="CAM 1" />
        </div>
      ) : (
        <div className="notice">
          Live stream not configured. Set <code className="mono">VITE_CAMERA_BASE</code>{' '}
          (e.g. <code className="mono">https://cam.fuckinghell.xyz</code>) in the Vercel
          environment and redeploy.
        </div>
      )}
    </div>
  )
}

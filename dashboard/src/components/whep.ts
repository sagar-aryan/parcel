/** WHEP session manager — connections live at module scope, not inside React.
 *
 * The player component used to own its RTCPeerConnection, so navigating
 * Home -> Camera tore everything down and renegotiated from scratch (offer,
 * ICE gathering, DTLS, keyframe wait) on every visit. Sessions now outlive
 * the component: leaving the page just detaches the <video>, and coming back
 * re-attaches to the still-flowing stream instantly. A session is only closed
 * after GRACE_MS with nobody attached, so an abandoned tab cannot stream
 * mobile data forever.
 */

const CAM_BASE: string = (import.meta as any).env?.VITE_CAMERA_BASE || ''

export type WhepStatus = 'connecting' | 'live' | 'retrying' | 'error'

export interface WhepView {
  status: WhepStatus
  stream: MediaStream | null
}

type Sub = (v: WhepView) => void

interface Session {
  ice: RTCIceServer[]
  pc: RTCPeerConnection | null
  stream: MediaStream | null
  resource: string | null
  status: WhepStatus
  holders: number
  subs: Set<Sub>
  retries: number
  retryTimer: number | undefined
  releaseTimer: number | undefined
  watchdog: number | undefined
  lastBytes: number
  stalls: number
}

const GRACE_MS = 60_000
const sessions = new Map<string, Session>()

function emit(s: Session) {
  const v: WhepView = { status: s.status, stream: s.stream }
  s.subs.forEach((f) => f(v))
}

/** Resolve once ICE gathering completes, or shortly after the first relay
 *  candidate arrives, capped at capMs. The offer MUST carry the relay
 *  candidate: MediaMTX's WHEP is plain offer/answer with no trickle, and in
 *  the worst NAT case (symmetric phone CGNAT + port-restricted home router)
 *  the relay pair is the only one that can complete. The cap keeps an
 *  unreachable TURN server from stalling startup. */
function waitForIce(pc: RTCPeerConnection, capMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    let grace: number | undefined
    const finish = () => {
      pc.removeEventListener('icegatheringstatechange', onState)
      pc.removeEventListener('icecandidate', onCand as EventListener)
      window.clearTimeout(cap)
      window.clearTimeout(grace)
      resolve()
    }
    const onState = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
    const onCand = (e: Event) => {
      const c = (e as RTCPeerConnectionIceEvent).candidate
      // One relay is enough to connect; give its sibling transport a moment
      // to land rather than waiting out the full gather.
      if (c?.type === 'relay' && grace === undefined) grace = window.setTimeout(finish, 250)
    }
    const cap = window.setTimeout(finish, capMs)
    pc.addEventListener('icegatheringstatechange', onState)
    pc.addEventListener('icecandidate', onCand as EventListener)
  })
}

function closePc(s: Session) {
  window.clearTimeout(s.retryTimer)
  s.retryTimer = undefined
  window.clearInterval(s.watchdog)
  s.watchdog = undefined
  if (s.resource) {
    const url = s.resource.startsWith('http') ? s.resource : `${CAM_BASE}${s.resource}`
    // Tell MediaMTX to drop the session promptly rather than waiting on ICE timeout.
    fetch(url, { method: 'DELETE', keepalive: true }).catch(() => {})
    s.resource = null
  }
  s.pc?.close()
  s.pc = null
  s.stream = null
}

function destroy(path: string) {
  const s = sessions.get(path)
  if (!s) return
  closePc(s)
  window.clearTimeout(s.releaseTimer)
  sessions.delete(path)
}

function scheduleRetry(path: string) {
  const s = sessions.get(path)
  if (!s) return
  if (s.holders === 0) {
    destroy(path) // nobody watching — stop burning data instead of retrying
    return
  }
  const n = Math.min(s.retries++, 4)
  const delay = Math.min(1000 * 2 ** n, 10000)
  s.status = 'retrying'
  s.stream = null
  emit(s)
  window.clearTimeout(s.retryTimer)
  s.retryTimer = window.setTimeout(() => connect(path), delay)
}

/** Watchdog: "connected" with no bytes for ~8s is a silent freeze — restart. */
function startWatchdog(path: string) {
  const s = sessions.get(path)
  if (!s) return
  window.clearInterval(s.watchdog)
  s.lastBytes = 0
  s.stalls = 0
  s.watchdog = window.setInterval(async () => {
    const pc = s.pc
    if (!pc || pc.connectionState !== 'connected') return
    try {
      const stats = await pc.getStats()
      let bytes = 0
      stats.forEach((r: any) => {
        if (r.type === 'inbound-rtp' && r.kind === 'video') bytes = r.bytesReceived || 0
      })
      if (bytes > 0 && bytes === s.lastBytes) {
        if (++s.stalls >= 4) {
          s.stalls = 0
          if (s.holders > 0) {
            s.retries = 0
            connect(path)
          } else {
            destroy(path)
          }
        }
      } else {
        s.stalls = 0
      }
      s.lastBytes = bytes
    } catch {
      /* stats unavailable — ignore */
    }
  }, 2000)
}

function connect(path: string) {
  const s = sessions.get(path)
  if (!s) return
  closePc(s)
  s.status = s.retries > 0 ? 'retrying' : 'connecting'
  emit(s)

  const pc = new RTCPeerConnection({
    iceServers: s.ice,
    iceCandidatePoolSize: 4,
  })
  s.pc = pc
  // Video only — the webcams carry no audio, and asking for an audio track
  // just adds negotiation the server has to refuse.
  pc.addTransceiver('video', { direction: 'recvonly' })

  pc.ontrack = (e) => {
    if (s.pc === pc && e.streams[0]) {
      s.stream = e.streams[0]
      emit(s)
    }
  }

  pc.onconnectionstatechange = () => {
    if (s.pc !== pc) return
    const st = pc.connectionState
    if (st === 'connected') {
      s.retries = 0
      s.status = 'live'
      emit(s)
    } else if (st === 'failed' || st === 'disconnected' || st === 'closed') {
      scheduleRetry(path)
    }
  }

  ;(async () => {
    try {
      await pc.setLocalDescription(await pc.createOffer())
      await waitForIce(pc, 2500)
      if (s.pc !== pc) return
      const res = await fetch(`${CAM_BASE}/${path}/whep`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body: pc.localDescription!.sdp, // carries the gathered candidates
      })
      if (!res.ok) throw new Error(`WHEP ${res.status}`)
      s.resource = res.headers.get('Location')
      const answer = await res.text()
      if (s.pc !== pc) return
      await pc.setRemoteDescription({ type: 'answer', sdp: answer })
    } catch (err) {
      console.warn('WHEP', path, err)
      if (s.pc === pc) scheduleRetry(path)
    }
  })()

  startWatchdog(path)
}

export const whep = {
  /** Attach a viewer. Reuses a live/connecting session; connects otherwise. */
  acquire(path: string, ice: RTCIceServer[], cb: Sub): void {
    let s = sessions.get(path)
    if (!s) {
      s = {
        ice, pc: null, stream: null, resource: null, status: 'connecting',
        holders: 0, subs: new Set(), retries: 0, retryTimer: undefined,
        releaseTimer: undefined, watchdog: undefined, lastBytes: 0, stalls: 0,
      }
      sessions.set(path, s)
    }
    if (ice.length) s.ice = ice
    s.subs.add(cb)
    s.holders++
    window.clearTimeout(s.releaseTimer)
    const st = s.pc?.connectionState
    if (!s.pc || st === 'failed' || st === 'closed' || st === 'disconnected') {
      s.retries = 0
      connect(path)
    } else {
      cb({ status: s.status, stream: s.stream })
    }
  },

  /** Detach a viewer. The session survives GRACE_MS for a quick return. */
  release(path: string, cb: Sub): void {
    const s = sessions.get(path)
    if (!s) return
    s.subs.delete(cb)
    s.holders = Math.max(0, s.holders - 1)
    if (s.holders === 0) {
      window.clearTimeout(s.releaseTimer)
      s.releaseTimer = window.setTimeout(() => destroy(path), GRACE_MS)
    }
  },

  /** Manual retry button. */
  retry(path: string): void {
    const s = sessions.get(path)
    if (!s) return
    s.retries = 0
    connect(path)
  },

  /** Immediate teardown, skipping the grace — for quality switches, where
   *  letting the old stream linger would double the uplink load. */
  drop(path: string): void {
    destroy(path)
  },
}

if (typeof window !== 'undefined') {
  // Mobile browsers suspend WebRTC in background tabs; revive on return.
  const revive = () => {
    if (document.visibilityState !== 'visible') return
    for (const path of [...sessions.keys()]) {
      const s = sessions.get(path)!
      const st = s.pc?.connectionState
      if (s.holders > 0 && st !== 'connected' && st !== 'connecting' && st !== 'new') {
        s.retries = 0
        connect(path)
      }
    }
  }
  document.addEventListener('visibilitychange', revive)
  window.addEventListener('online', revive)
  window.addEventListener('pagehide', () => {
    for (const path of [...sessions.keys()]) destroy(path)
  })
}

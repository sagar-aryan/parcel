import { useState, useEffect } from 'react'
import { Link } from 'react-router-dom'
import { api, EventRow, agoText } from '../api'
import { useLive } from '../components/useLive'
import { useAuth } from '../auth'
import { supabase } from '../supabase'
import {
  IconPlus, IconUnlock, IconShield, IconAlert, IconDoor, IconKey, IconPulse,
  IconImage, IconBell, IconBox, IconCheck, IconPin,
} from '../components/Icons'

/** Machine state -> what a person should read. */
const NICE: Record<string, string> = {
  BOOT: 'Booting', READY: 'Ready', WAITING_FOR_OTP: 'Awaiting code',
  OTP_VERIFIED: 'Code OK', UNLOCKING: 'Unlocking', WAIT_FOR_OPEN: 'Open the door',
  WAIT_FOR_CLOSE: 'Close the door', LOCKING: 'Locking', COMPLETE: 'Complete',
  ALARM: 'Alarm', ERROR: 'Error', OFFLINE: 'Offline',
}
const tone = (s: string) =>
  s === 'ALARM' || s === 'ERROR' ? 'red' : s === 'OFFLINE' ? 'mute'
    : s === 'READY' ? 'green' : 'blue'
const statusWord = (s: string) =>
  s === 'ALARM' ? 'Breach' : s === 'ERROR' ? 'Fault' : s === 'OFFLINE' ? 'No contact'
    : s === 'READY' ? 'Secure' : 'In use'

function greeting() {
  const h = new Date().getHours()
  return h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'
}

function eventLook(type: string) {
  const t = type.toLowerCase()
  if (t === 'alarm' || t === 'tamper') return { Icon: IconAlert, tn: 'red' }
  if (t === 'notify') return { Icon: IconBell, tn: 'amber' }
  if (t === 'door') return { Icon: IconDoor, tn: 'blue' }
  if (t === 'otp') return { Icon: IconKey, tn: 'blue' }
  if (t === 'photo' || t === 'stream') return { Icon: IconImage, tn: '' }
  if (t === 'stepper') return { Icon: IconBox, tn: '' }
  if (t === 'gps') return { Icon: IconPin, tn: '' }
  return { Icon: IconPulse, tn: '' }
}

function summarize(e: EventRow): string {
  if (!e.detail) return e.state || ''
  try {
    const d = JSON.parse(e.detail)
    return String(d.reason || d.message || d.event || d.action || e.state || '')
  } catch {
    return e.detail
  }
}

export default function Home() {
  const { name: displayName, email } = useAuth()
  const health = useLive(() => api.health(), ['device_state'])
  const otps = useLive(() => api.listOtp(), ['otp'])
  const events = useLive(() => api.events(6), ['events'])
  const photos = useLive(() => api.photos(60), ['photos'])
  const photoCount = useLive(() => api.photoCount(), ['photos'])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState('')
  const [thumbs, setThumbs] = useState<Record<number, string>>({})

  const state = health.data?.state || '—'
  const offline = !!health.data?.offline
  const activeOtps = (otps.data || []).filter((o) => o.status === 'active').length
  const shots = (photos.data || []).filter((p) => p.uploaded).slice(0, 4)
  // Prefer the name the owner chose; an email local-part is not a name.
  const name = displayName || 'there'

  const key = shots.map((p) => p.id).join(',')
  useEffect(() => {
    if (shots.length === 0) return
    let dead = false
    supabase.storage
      .from('parcel-photos')
      .createSignedUrls(shots.map((p) => `${p.id}.jpg`), 3600)
      .then(({ data }) => {
        if (dead || !data) return
        const m: Record<number, string> = {}
        data.forEach((d, i) => d.signedUrl && (m[shots[i].id] = d.signedUrl))
        setThumbs((p) => ({ ...p, ...m }))
      })
    return () => { dead = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  const act = async (fn: () => Promise<any>, label: string) => {
    setBusy(label)
    try {
      await fn()
      setMsg({ ok: true, text: `${label} done` })
      health.refresh()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    } finally {
      setBusy('')
    }
  }

  return (
    <div>
      {msg && <div className={`notice ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}

      {offline && (
        <div className="notice mute">
          <b>Locker offline</b> · last seen {agoText(health.data?.updated_at)}
        </div>
      )}

      {/* ---------- hero ---------- */}
      <div className="card">
        <div className="spread" style={{ alignItems: 'flex-start' }}>
          <div>
            <div className="hero-greet">{greeting()},</div>
            <div className="hero-name">{name} 👋</div>
            {!displayName && (
              <Link to="/profile" className="muted" style={{ fontSize: 12.5, textDecoration: 'underline' }}>
                Set your name
              </Link>
            )}
          </div>
          <Link to="/otp" className="btn soft sm">
            <IconPlus s={16} /> New code
          </Link>
        </div>

        <div className="hero-row">
          <div
            className="hero-state"
            style={offline ? { color: 'var(--muted)' } : undefined}
          >
            {NICE[state] || state}
          </div>
          <div className="hero-meta">
            <div className="label">System</div>
            <span className={`pill ${tone(state)}`} style={{ marginTop: 5 }}>
              <span className="led" />
              {statusWord(state)}
            </span>
          </div>
        </div>

        <div className="row" style={{ marginTop: 16, gap: 8 }}>
          <button
            className="btn"
            style={{ flex: 1 }}
            disabled={!!busy || offline}
            onClick={() => act(api.unlock, 'Unlock')}
          >
            <IconUnlock s={17} /> {busy === 'Unlock' ? 'Unlocking…' : 'Unlock'}
          </button>
          {state === 'ALARM' && (
            <button
              className="btn danger"
              style={{ flex: 1 }}
              disabled={!!busy || offline}
              onClick={() => act(api.clearAlarm, 'Clear alarm')}
            >
              <IconShield s={17} /> {busy === 'Clear alarm' ? 'Clearing…' : 'Clear alarm'}
            </button>
          )}
        </div>
      </div>

      {/* ---------- tiles ---------- */}
      <div className="tiles">
        <div className="tile">
          <div className="label">Codes</div>
          <div className="tile-val">{activeOtps}</div>
        </div>
        <div className="tile">
          <div className="label">Broker</div>
          <div
            className="tile-val"
            style={{
              color: offline ? 'var(--muted)' : health.data?.mqtt ? 'var(--green)' : 'var(--red)',
            }}
          >
            {offline ? '—' : health.data?.mqtt ? 'Up' : 'Down'}
          </div>
        </div>
        <div className="tile">
          <div className="label">Photos</div>
          {/* Guard the type: rendering a non-primitive here would unmount the
              whole app with "Objects are not valid as a React child". */}
          <div className="tile-val">
            {typeof photoCount.data === 'number' ? photoCount.data : '—'}
          </div>
        </div>
      </div>

      {/* ---------- recent captures ---------- */}
      {shots.length > 0 && (
        <>
          <div className="section-head">
            <h2>Recent captures</h2>
            <Link to="/activity?tab=photos">View all →</Link>
          </div>
          <div className="photo-grid">
            {shots.map((p) => (
              <a
                key={p.id}
                className="cam-tile"
                href={thumbs[p.id] || undefined}
                target="_blank"
                rel="noreferrer"
                style={{ padding: 0, aspectRatio: '1/1' }}
              >
                {thumbs[p.id] ? (
                  <img
                    src={thumbs[p.id]}
                    alt={p.camera || 'capture'}
                    loading="lazy"
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                  />
                ) : (
                  <div className="sk" style={{ width: '100%', height: '100%', borderRadius: 0 }} />
                )}
              </a>
            ))}
          </div>
        </>
      )}

      {/* ---------- recent activity ---------- */}
      <div className="section-head">
        <h2>Recent activity</h2>
        <Link to="/activity">View all →</Link>
      </div>
      <div className="card flush">
        {(events.data || []).length === 0 ? (
          <div className="empty">
            <div className="empty-ico"><IconCheck s={28} /></div>
            Nothing has happened yet.
          </div>
        ) : (
          <div className="list">
            {(events.data || []).map((e) => {
              const { Icon, tn } = eventLook(e.type)
              return (
                <div className="list-row" key={e.id}>
                  <span className={`dotmark ${tn}`}><Icon s={17} /></span>
                  <div className="grow">
                    <div className="t1">{e.type.replace(/_/g, ' ')}</div>
                    <div className="t2">{summarize(e)}</div>
                  </div>
                  <div className="rt t2">{e.created_at}</div>
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}

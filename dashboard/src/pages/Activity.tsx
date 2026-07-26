import { useEffect, useState } from 'react'
import { useLive } from '../components/useLive'
import { api, EventRow } from '../api'
import { supabase } from '../supabase'
import {
  IconAlert, IconDoor, IconKey, IconPulse, IconImage, IconBell, IconBox, IconPin, IconCheck,
} from '../components/Icons'

/** Map an event type to an icon + tone so the log scans visually. */
function eventLook(type: string, state: string | null) {
  const t = type.toLowerCase()
  if (t === 'alarm' || t === 'tamper') return { Icon: IconAlert, tone: 'red' }
  if (t === 'notify') return { Icon: IconBell, tone: 'amber' }
  if (t === 'door') return { Icon: IconDoor, tone: 'blue' }
  if (t === 'otp') return { Icon: IconKey, tone: 'blue' }
  if (t === 'photo' || t === 'stream') return { Icon: IconImage, tone: '' }
  if (t === 'stepper') return { Icon: IconBox, tone: '' }
  if (t === 'gps') return { Icon: IconPin, tone: '' }
  if (state === 'COMPLETE' || state === 'READY') return { Icon: IconCheck, tone: 'green' }
  return { Icon: IconPulse, tone: '' }
}

function summarize(e: EventRow): string {
  if (!e.detail) return e.state || ''
  try {
    const d = JSON.parse(e.detail)
    if (d.reason) return String(d.reason)
    if (d.message) return String(d.message)
    if (d.event) return String(d.event)
    if (d.action) return d.result ? `${d.action} → ${d.result}` : String(d.action)
    return e.state || ''
  } catch {
    return e.detail
  }
}

function EventsTab() {
  const events = useLive(() => api.events(120), ['events'])
  const rows = events.data || []

  if (events.loading && rows.length === 0) {
    return (
      <div className="card flush">
        {[0, 1, 2, 3, 4].map((i) => (
          <div className="list-row" key={i}>
            <div className="sk" style={{ width: 34, height: 34, borderRadius: 10 }} />
            <div className="grow">
              <div className="sk" style={{ height: 13, width: '45%' }} />
              <div className="sk" style={{ height: 11, width: '65%', marginTop: 6 }} />
            </div>
          </div>
        ))}
      </div>
    )
  }

  if (rows.length === 0) {
    return (
      <div className="card">
        <div className="empty">
          <div className="empty-ico"><IconPulse s={30} /></div>
          No activity recorded yet.
        </div>
      </div>
    )
  }

  return (
    <div className="card flush">
      <div className="list">
        {rows.map((e) => {
          const { Icon, tone } = eventLook(e.type, e.state)
          return (
            <div className="list-row" key={e.id}>
              <span className={`dotmark ${tone}`}><Icon s={17} /></span>
              <div className="grow">
                <div className="t1">{e.type.replace(/_/g, ' ')}</div>
                <div className="t2">{summarize(e)}</div>
              </div>
              <div className="rt t2">{e.created_at}</div>
            </div>
          )
        })}
      </div>
    </div>
  )
}

const PAGE = 60

function PhotosTab() {
  // Only photos that reached cloud storage can be displayed; a row with
  // bytes=0 is a capture that failed and has no image behind it.
  const [limit, setLimit] = useState(PAGE)
  const photos = useLive(() => api.photos(limit), ['photos'], 20000, [limit])
  const all = photos.data || []
  const rows = all.filter((p) => p.uploaded)
  const more = all.length >= limit
  const [urls, setUrls] = useState<Record<number, string>>({})

  const key = rows.map((p) => p.id).join(',')
  useEffect(() => {
    if (rows.length === 0) return
    let cancelled = false
    supabase.storage
      .from('parcel-photos')
      .createSignedUrls(rows.map((p) => `${p.id}.jpg`), 3600)
      .then(({ data }) => {
        if (cancelled || !data) return
        const m: Record<number, string> = {}
        data.forEach((d, i) => {
          if (d.signedUrl) m[rows[i].id] = d.signedUrl
        })
        setUrls((prev) => ({ ...prev, ...m }))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  if (rows.length === 0) {
    return (
      <div className="card">
        <div className="empty">
          <div className="empty-ico"><IconImage s={30} /></div>
          No photos yet. Both cameras capture every 10 seconds while the lid is open.
        </div>
      </div>
    )
  }

  return (
    <>
    <div className="photo-grid">
      {rows.map((p) => (
        <a
          key={p.id}
          className="cam-tile"
          href={urls[p.id] || undefined}
          target="_blank"
          rel="noreferrer"
          style={{ padding: 0, aspectRatio: '1/1' }}
        >
          {urls[p.id] ? (
            <img
              src={urls[p.id]}
              alt={`${p.camera} ${p.taken_at}`}
              loading="lazy"
              style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
            />
          ) : (
            <div className="sk" style={{ width: '100%', height: '100%', borderRadius: 0 }} />
          )}
          <div className="photo-cap">
            {p.camera} · {p.taken_at}
          </div>
        </a>
      ))}
    </div>
    {more && (
      <button
        className="btn ghost block"
        style={{ marginTop: 14 }}
        onClick={() => setLimit((l) => l + PAGE)}
      >
        Load more
      </button>
    )}
    </>
  )
}

export default function Activity() {
  const [tab, setTab] = useState<'events' | 'photos'>(() =>
    new URLSearchParams(location.search).get('tab') === 'photos' ? 'photos' : 'events',
  )

  return (
    <div>
      <h1 className="page-title">Activity</h1>
      <p className="page-sub">Everything the locker has recorded.</p>

      <div className="tabs">
        <button className={tab === 'events' ? 'on' : ''} onClick={() => setTab('events')}>
          Events
        </button>
        <button className={tab === 'photos' ? 'on' : ''} onClick={() => setTab('photos')}>
          Photos
        </button>
      </div>

      {tab === 'events' ? <EventsTab /> : <PhotosTab />}
    </div>
  )
}

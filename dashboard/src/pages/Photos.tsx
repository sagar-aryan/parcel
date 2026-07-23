import { useEffect, useState } from 'react'
import { useLive } from '../components/useLive'
import { api } from '../api'
import { supabase } from '../supabase'

export default function Photos() {
  const photos = useLive(() => api.photos(80), ['photos'])
  const rows = photos.data || []
  const uploaded = rows.filter((p) => p.uploaded)
  const [urls, setUrls] = useState<Record<number, string>>({})

  // Fetch short-lived signed URLs for the private bucket. Only the logged-in
  // owner (authenticated role) is allowed to, so the images stay private.
  const key = uploaded.map((p) => p.id).join(',')
  useEffect(() => {
    if (uploaded.length === 0) return
    let cancelled = false
    supabase.storage
      .from('parcel-photos')
      .createSignedUrls(uploaded.map((p) => `${p.id}.jpg`), 3600)
      .then(({ data }) => {
        if (cancelled || !data) return
        const m: Record<number, string> = {}
        data.forEach((d, i) => {
          if (d.signedUrl) m[uploaded[i].id] = d.signedUrl
        })
        setUrls((prev) => ({ ...prev, ...m }))
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])

  return (
    <div>
      <h1 className="page-title">Photos</h1>
      <p className="page-sub">Captured every 10s while the lid is open — stored privately in the cloud.</p>

      {uploaded.length === 0 && (
        <div className="notice ok">
          No captured images yet. When the lid opens, both cameras grab 1080p JPEGs
          every 10 seconds; they upload to private cloud storage and appear here.
        </div>
      )}

      {uploaded.length > 0 && (
        <div className="cam-grid" style={{ marginBottom: 16 }}>
          {uploaded.map((p) => (
            <a
              key={p.id}
              className="cam-tile"
              href={urls[p.id] || undefined}
              target="_blank"
              rel="noreferrer"
              style={{ display: 'block', padding: 0, overflow: 'hidden', position: 'relative' }}
            >
              {urls[p.id] ? (
                <img
                  src={urls[p.id]}
                  alt={`${p.camera} ${p.taken_at}`}
                  loading="lazy"
                  style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                />
              ) : (
                <div style={{ padding: 24 }}>loading…</div>
              )}
              <div className="photo-cap">
                {p.camera} · {p.taken_at}
              </div>
            </a>
          ))}
        </div>
      )}

      <div className="card">
        <h3>Capture log</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Camera</th>
                <th>Taken</th>
                <th>Size</th>
                <th>Stored</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>{p.id}</td>
                  <td>{p.camera || '—'}</td>
                  <td className="muted">{p.taken_at}</td>
                  <td>{p.bytes ? `${(p.bytes / 1024).toFixed(0)} KB` : '—'}</td>
                  <td>{p.uploaded ? 'cloud' : p.bytes ? 'pi only' : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

import { useState } from 'react'
import { useLive } from '../components/useLive'
import { api } from '../api'

export default function Gps() {
  const fixes = useLive(() => api.gps(50), ['gps'])
  const settings = useLive(() => api.settings(), ['settings'])
  const [msg, setMsg] = useState<string | null>(null)

  const latest = fixes.data?.[0]
  const s = Object.fromEntries((settings.data || []).map((x) => [x.key, x.value]))
  const origin =
    s['gps_origin_lat'] && s['gps_origin_lng']
      ? `${s['gps_origin_lat']}, ${s['gps_origin_lng']}`
      : 'not set'

  const setOrigin = async () => {
    try {
      await api.setOrigin({})
      setMsg('Origin set to latest fix')
      settings.refresh()
    } catch (e: any) {
      setMsg(e.message)
    }
  }

  const mapUrl = latest?.lat
    ? `https://www.openstreetmap.org/?mlat=${latest.lat}&mlon=${latest.lng}#map=17/${latest.lat}/${latest.lng}`
    : null

  return (
    <div>
      <h1 className="page-title">GPS</h1>
      <p className="page-sub">Anti-move theft detection — geofence around a fixed origin.</p>

      {msg && <div className="notice ok">{msg}</div>}

      <div className="grid cols-3">
        <div className="card">
          <h3>Latest fix</h3>
          <div className="stat small">
            {latest?.lat ? `${latest.lat.toFixed(5)}, ${latest.lng!.toFixed(5)}` : '—'}
          </div>
          <div className="muted" style={{ marginTop: 6 }}>
            {latest?.recorded_at || 'no fix yet'}
          </div>
        </div>
        <div className="card">
          <h3>Geofence origin</h3>
          <div className="stat small">{origin}</div>
          <div className="muted" style={{ marginTop: 6 }}>
            radius {s['gps_geofence_radius_m'] || '50'} m
          </div>
        </div>
        <div className="card">
          <h3>Status</h3>
          <span className={`pill ${latest?.moved ? 'red' : 'green'}`}>
            <span className="led" />
            {latest?.moved ? 'MOVED' : 'In place'}
          </span>
          <div style={{ marginTop: 14 }}>
            <button className="btn ghost" onClick={setOrigin}>
              Set origin to latest fix
            </button>
          </div>
        </div>
      </div>

      {mapUrl && (
        <div className="card" style={{ marginTop: 16 }}>
          <h3>Map</h3>
          <a className="btn ghost" href={mapUrl} target="_blank" rel="noreferrer">
            Open latest position in OpenStreetMap ↗
          </a>
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Recent fixes</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Lat</th>
                <th>Lng</th>
                <th>Accuracy</th>
                <th>Moved</th>
              </tr>
            </thead>
            <tbody>
              {(fixes.data || []).map((f) => (
                <tr key={f.id}>
                  <td className="muted">{f.recorded_at}</td>
                  <td>{f.lat?.toFixed(5) ?? '—'}</td>
                  <td>{f.lng?.toFixed(5) ?? '—'}</td>
                  <td>{f.accuracy ?? '—'}</td>
                  <td>{f.moved ? 'yes' : 'no'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

import { useLive } from '../components/useLive'
import { api } from '../api'

export default function Photos() {
  const photos = useLive(() => api.photos(80), ['photos'])
  const rows = photos.data || []
  const real = rows.filter((p) => p.bytes > 0)

  return (
    <div>
      <h1 className="page-title">Photos</h1>
      <p className="page-sub">Captured every 10s while the lid is open (files on the Pi).</p>

      {real.length === 0 && (
        <div className="notice ok">
          No captured images yet. Once the USB webcams are plugged in, lid-open events
          store 1080p JPEGs on the Pi and appear here.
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
                <th>Path</th>
                <th>Synced</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>{p.id}</td>
                  <td>{p.camera || '—'}</td>
                  <td className="muted">{p.taken_at}</td>
                  <td>{p.bytes ? `${(p.bytes / 1024).toFixed(0)} KB` : '—'}</td>
                  <td>
                    <code className="mono">{p.path}</code>
                  </td>
                  <td>{p.uploaded ? 'yes' : 'no'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

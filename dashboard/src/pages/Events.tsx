import { useLive } from '../components/useLive'
import { api } from '../api'

export default function Events() {
  const events = useLive(() => api.events(100), ['events'])
  return (
    <div>
      <h1 className="page-title">Events</h1>
      <p className="page-sub">State transitions, unlocks, alarms and door activity.</p>
      <div className="card">
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Time</th>
                <th>Type</th>
                <th>State</th>
                <th>Detail</th>
              </tr>
            </thead>
            <tbody>
              {(events.data || []).map((e) => (
                <tr key={e.id}>
                  <td>{e.id}</td>
                  <td className="muted">{e.created_at}</td>
                  <td>{e.type}</td>
                  <td>{e.state || '—'}</td>
                  <td>
                    <code className="mono">{e.detail || ''}</code>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

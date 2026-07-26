import { useLive } from '../components/useLive'
import { api, agoText } from '../api'
import StatePill from '../components/StatePill'

export default function Diagnostics() {
  const health = useLive(() => api.health(), ['device_state'])
  const events = useLive(() => api.events(200), ['events'])
  const offline = !!health.data?.offline

  const counts: Record<string, number> = {}
  for (const e of events.data || []) counts[e.type] = (counts[e.type] || 0) + 1

  return (
    <div>
      <h1 className="page-title">Diagnostics</h1>
      <p className="page-sub">Cloud plane, mirror freshness, and state.</p>

      <div className="grid cols-3">
        <div className="card">
          <h3>Locker (Pi)</h3>
          <span className={`pill ${offline ? 'amber' : 'green'}`}>
            <span className="led" />
            {offline ? 'Offline' : 'Online'}
          </span>
          <div className="muted" style={{ marginTop: 8 }}>
            last heartbeat {agoText(health.data?.updated_at)}
          </div>
        </div>
        <div className="card">
          <h3>State machine</h3>
          <StatePill state={health.data?.state || '—'} />
          <div className="muted" style={{ marginTop: 8 }}>
            {offline
              ? `last known: ${health.data?.last_state || '—'}`
              : `mirror updated: ${health.data?.updated_at ? new Date(health.data.updated_at).toLocaleTimeString() : '—'}`}
          </div>
        </div>
        <div className="card">
          <h3>MQTT</h3>
          <span className={`pill ${offline ? '' : health.data?.mqtt ? 'green' : 'red'}`}>
            <span className="led" />
            {offline ? 'Unknown' : health.data?.mqtt ? 'Connected' : 'Down'}
          </span>
          <div className="muted" style={{ marginTop: 8 }}>
            cloud: {health.error ? 'unreachable' : 'reachable'}
          </div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Event counts (recent 200)</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Count</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(counts).map(([t, c]) => (
                <tr key={t}>
                  <td>{t}</td>
                  <td>{c}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

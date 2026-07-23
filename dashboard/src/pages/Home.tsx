import { useState } from 'react'
import { api } from '../api'
import { useLive } from '../components/useLive'
import StatePill from '../components/StatePill'

export default function Home() {
  const health = useLive(() => api.health(), ['device_state'])
  const otps = useLive(() => api.listOtp(), ['otp'])
  const events = useLive(() => api.events(6), ['events'])
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const state = health.data?.state || '—'
  const activeOtps = (otps.data || []).filter((o) => o.status === 'active').length

  const act = async (fn: () => Promise<any>, label: string) => {
    try {
      await fn()
      setMsg({ ok: true, text: `${label} sent` })
      health.refresh()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    }
  }

  return (
    <div>
      <h1 className="page-title">Overview</h1>
      <p className="page-sub">Live status of the locker.</p>

      {msg && <div className={`notice ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}

      <div className="grid cols-3">
        <div className="card">
          <h3>State</h3>
          <StatePill state={state} />
        </div>
        <div className="card">
          <h3>MQTT broker</h3>
          <span className={`pill ${health.data?.mqtt ? 'green' : 'red'}`}>
            <span className="led" />
            {health.data?.mqtt ? 'Connected' : 'Down'}
          </span>
        </div>
        <div className="card">
          <h3>Active OTPs</h3>
          <div className="stat">{activeOtps}</div>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Owner controls</h3>
        <div className="row">
          <button className="btn" onClick={() => act(api.unlock, 'Unlock')}>
            Remote unlock
          </button>
          <button className="btn danger" onClick={() => act(api.clearAlarm, 'Clear alarm')}>
            Clear alarm
          </button>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>Recent activity</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Time</th>
                <th>Type</th>
                <th>State</th>
              </tr>
            </thead>
            <tbody>
              {(events.data || []).map((e) => (
                <tr key={e.id}>
                  <td className="muted">{e.created_at}</td>
                  <td>{e.type}</td>
                  <td>{e.state || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

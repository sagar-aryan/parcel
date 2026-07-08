import { useState } from 'react'
import { api } from '../api'
import { usePoll } from '../components/usePoll'

export default function Otp() {
  const list = usePoll(() => api.listOtp(), 5000)
  const [courier, setCourier] = useState('amazon')
  const [label, setLabel] = useState('')
  const [code, setCode] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    setCreated(null)
    try {
      const r = await api.createOtp({
        courier,
        label: label || undefined,
        code: code || undefined,
      })
      setCreated(r.code)
      setLabel('')
      setCode('')
      list.refresh()
    } catch (e: any) {
      setErr(e.message)
    }
  }

  const cancel = async (id: number) => {
    await api.cancelOtp(id)
    list.refresh()
  }

  const badge = (s: string) =>
    s === 'active'
      ? 'green'
      : s === 'used'
        ? 'blue'
        : s === 'verifying'
          ? 'amber'
          : 'red'

  return (
    <div>
      <h1 className="page-title">OTP</h1>
      <p className="page-sub">
        Register a delivery code. The agent enters it on the keypad or here to unlock.
      </p>

      <div className="grid cols-2">
        <div className="card">
          <h3>Create OTP</h3>
          <form onSubmit={create}>
            <label className="field">
              <span>Courier</span>
              <select value={courier} onChange={(e) => setCourier(e.target.value)}>
                <option value="amazon">Amazon</option>
                <option value="flipkart">Flipkart</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label className="field">
              <span>Label (optional)</span>
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Books order" />
            </label>
            <label className="field">
              <span>Code (blank = auto-generate 6 digits)</span>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="auto" />
            </label>
            {err && <div className="notice err">{err}</div>}
            {created && (
              <div className="notice ok">
                OTP created: <b style={{ fontSize: 18 }}>{created}</b> — share with the courier.
              </div>
            )}
            <button className="btn">Create OTP</button>
          </form>
        </div>

        <div className="card">
          <h3>Test verify</h3>
          <p className="muted" style={{ marginTop: 0 }}>
            Simulate the agent submitting a code (this really unlocks).
          </p>
          <VerifyBox onDone={() => list.refresh()} />
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h3>All OTPs</h3>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>ID</th>
                <th>Courier</th>
                <th>Label</th>
                <th>Status</th>
                <th>Attempts</th>
                <th>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {(list.data || []).map((o) => (
                <tr key={o.id}>
                  <td>{o.id}</td>
                  <td>{o.courier || '—'}</td>
                  <td>{o.label || '—'}</td>
                  <td>
                    <span className={`pill ${badge(o.status)}`}>
                      <span className="led" />
                      {o.status}
                    </span>
                  </td>
                  <td>{o.attempts}</td>
                  <td className="muted">{o.created_at}</td>
                  <td>
                    {o.status === 'active' && (
                      <button className="btn ghost" onClick={() => cancel(o.id)}>
                        Cancel
                      </button>
                    )}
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

function VerifyBox({ onDone }: { onDone: () => void }) {
  const [code, setCode] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    try {
      const r = await api.verifyOtp(code)
      setMsg({ ok: true, text: `Accepted → ${r.state}` })
      setCode('')
      onDone()
    } catch (e: any) {
      setMsg({ ok: false, text: e.message })
    }
  }
  return (
    <form onSubmit={submit}>
      <label className="field">
        <span>Code</span>
        <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="123456" />
      </label>
      {msg && <div className={`notice ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
      <button className="btn">Submit code</button>
    </form>
  )
}

import { useState } from 'react'
import { api } from '../api'
import { useLive } from '../components/useLive'
import { IconKey, IconPlus, IconCheck } from '../components/Icons'
import Select from '../components/Select'

const COURIERS = [
  { value: 'amazon', label: 'Amazon' },
  { value: 'flipkart', label: 'Flipkart' },
  { value: 'other', label: 'Other' },
]

const badge = (s: string) =>
  s === 'active' ? 'green' : s === 'used' ? 'blue' : s === 'verifying' ? 'amber' : 'red'

export default function Otp() {
  const list = useLive(() => api.listOtp(), ['otp'])
  const [courier, setCourier] = useState('amazon')
  const [label, setLabel] = useState('')
  const [code, setCode] = useState('')
  const [created, setCreated] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)
  const [copied, setCopied] = useState<number | null>(null)

  const copy = async (code: string, id: number) => {
    try {
      await navigator.clipboard.writeText(code)
      setCopied(id)
      setTimeout(() => setCopied(null), 1800)
    } catch {
      /* clipboard blocked — the code is on screen to read anyway */
    }
  }

  const create = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr(null)
    setCreated(null)
    setBusy(true)
    try {
      const r = await api.createOtp({
        courier,
        label: label || undefined,
        code: code || undefined,
      })
      setCreated(r.code)
      setLabel('')
      setCode('')
      setOpen(false)
      list.refresh()
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const cancel = async (id: number) => {
    await api.cancelOtp(id)
    list.refresh()
  }

  const rows = list.data || []
  const active = rows.filter((o) => o.status === 'active')

  return (
    <div>
      <h1 className="page-title">Access codes</h1>
      <p className="page-sub">
        A courier enters the code on the keypad to open the locker. Codes stay readable
        while pending and are erased once used.
      </p>

      {created && (
        <div className="card" style={{ textAlign: 'center' }}>
          <div className="label">New code — share with the courier</div>
          <div
            className="mono"
            style={{ fontSize: 40, fontWeight: 800, letterSpacing: '.14em', margin: '10px 0 4px' }}
          >
            {created}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>Valid for 8 hours</div>
        </div>
      )}

      {!open ? (
        <button className="btn block" onClick={() => setOpen(true)}>
          <IconPlus s={18} /> Create new code
        </button>
      ) : (
        <div className="card">
          <h3>Create code</h3>
          <form onSubmit={create}>
            <label className="field">
              <span>Courier</span>
              <Select value={courier} options={COURIERS} onChange={setCourier} label="Courier" />
            </label>
            <label className="field">
              <span>Label (optional)</span>
              <input
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="e.g. Books order"
              />
            </label>
            <label className="field">
              <span>Code (blank = auto-generate 6 digits)</span>
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="auto"
                inputMode="numeric"
              />
            </label>
            {err && <div className="notice err">{err}</div>}
            <div className="row" style={{ gap: 8 }}>
              <button className="btn" style={{ flex: 1 }} disabled={busy}>
                {busy ? 'Creating…' : 'Create'}
              </button>
              <button type="button" className="btn ghost" onClick={() => setOpen(false)}>
                Cancel
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="section-head">
        <h2>Codes</h2>
        <span className="muted" style={{ fontSize: 14 }}>{active.length} active</span>
      </div>

      <div className="card flush">
        {rows.length === 0 ? (
          <div className="empty">
            <div className="empty-ico"><IconKey s={30} /></div>
            No codes yet. Create one for your next delivery.
          </div>
        ) : (
          <div className="list">
            {rows.map((o) => (
              <div className="list-row" key={o.id}>
                <span className={`dotmark ${badge(o.status) === 'green' ? 'green' : ''}`}>
                  <IconKey s={17} />
                </span>
                <div className="grow">
                  <div className="t1">{o.label || o.courier || `Code #${o.id}`}</div>
                  {o.code ? (
                    <button
                      className="code-chip"
                      style={{ marginTop: 4 }}
                      onClick={() => copy(o.code!, o.id)}
                      title="Tap to copy"
                    >
                      {o.code}
                      {copied === o.id && <IconCheck s={14} />}
                    </button>
                  ) : (
                    <div className="t2 code-blank">••••••</div>
                  )}
                  <div className="t2">
                    {o.created_at}
                    {o.attempts > 0 && ` · ${o.attempts} attempt${o.attempts > 1 ? 's' : ''}`}
                  </div>
                </div>
                <div className="rt row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                  <span className={`pill ${badge(o.status)}`}>{o.status}</span>
                  {o.status === 'active' && (
                    <button className="btn ghost sm" onClick={() => cancel(o.id)}>
                      Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { api, Setting } from '../api'

export default function Settings() {
  const [rows, setRows] = useState<Setting[]>([])
  const [draft, setDraft] = useState<Record<string, string>>({})
  const [msg, setMsg] = useState<string | null>(null)

  const load = async () => {
    const s = await api.settings()
    setRows(s)
    setDraft(Object.fromEntries(s.map((x) => [x.key, x.value])))
  }
  useEffect(() => {
    load()
  }, [])

  const save = async (key: string) => {
    try {
      await api.putSetting(key, draft[key] ?? '')
      setMsg(`Saved ${key}`)
      load()
    } catch (e: any) {
      setMsg(e.message)
    }
  }

  return (
    <div>
      <h1 className="page-title">Settings</h1>
      <p className="page-sub">Timeouts, capture interval, geofence, and state.</p>

      {msg && <div className="notice ok">{msg}</div>}

      <div className="card">
        {rows.map((r) => {
          const dirty = (draft[r.key] ?? '') !== r.value
          return (
            <label className="field" key={r.key}>
              <span>{r.key.replace(/_/g, ' ')}</span>
              <div className="row" style={{ gap: 8, flexWrap: 'nowrap' }}>
                <input
                  value={draft[r.key] ?? ''}
                  onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
                />
                <button
                  className={`btn ${dirty ? '' : 'ghost'} sm`}
                  onClick={() => save(r.key)}
                  disabled={!dirty}
                >
                  Save
                </button>
              </div>
            </label>
          )
        })}
      </div>
    </div>
  )
}

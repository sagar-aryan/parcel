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
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Key</th>
                <th>Value</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.key}>
                  <td>
                    <code className="mono">{r.key}</code>
                  </td>
                  <td style={{ minWidth: 200 }}>
                    <input
                      value={draft[r.key] ?? ''}
                      onChange={(e) => setDraft({ ...draft, [r.key]: e.target.value })}
                    />
                  </td>
                  <td>
                    <button className="btn ghost" onClick={() => save(r.key)}>
                      Save
                    </button>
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

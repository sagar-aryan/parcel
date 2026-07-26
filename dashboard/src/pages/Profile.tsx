import { useEffect, useState } from 'react'
import { useAuth } from '../auth'
import { supabase } from '../supabase'
import { enablePush, disablePush, pushState, PushState } from '../push'
import { IconBell, IconLogout, IconCheck, IconBox } from '../components/Icons'

function DisplayName() {
  const { email, name, setName } = useAuth()
  const [draft, setDraft] = useState('')
  const [saved, setSaved] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => setDraft(name || ''), [name])

  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setErr(null)
    setSaved(false)
    try {
      await setName(draft.trim())
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="card">
      <h3>Your name</h3>
      <form onSubmit={save}>
        <label className="field">
          <span>Display name</span>
          <input
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="e.g. Aryan"
            maxLength={40}
            autoComplete="name"
          />
        </label>
        <div className="muted" style={{ fontSize: 12.5, marginTop: -6, marginBottom: 12 }}>
          Signed in as {email}
        </div>
        {err && <div className="notice err">{err}</div>}
        <button className="btn" disabled={busy || draft.trim() === (name || '')}>
          {busy ? 'Saving…' : saved ? <><IconCheck s={17} /> Saved</> : 'Save name'}
        </button>
      </form>
    </div>
  )
}

function ChangePassword() {
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setMsg(null)
    if (pw.length < 8) return setMsg({ ok: false, text: 'Use at least 8 characters' })
    if (pw !== pw2) return setMsg({ ok: false, text: 'The two passwords do not match' })
    setBusy(true)
    const { error } = await supabase.auth.updateUser({ password: pw })
    setBusy(false)
    if (error) return setMsg({ ok: false, text: error.message })
    setPw('')
    setPw2('')
    setMsg({ ok: true, text: 'Password updated' })
  }

  return (
    <div className="card">
      <h3>Password</h3>
      <form onSubmit={submit}>
        <label className="field">
          <span>New password</span>
          <input type="password" value={pw} onChange={(e) => setPw(e.target.value)}
            autoComplete="new-password" />
        </label>
        <label className="field">
          <span>Confirm new password</span>
          <input type="password" value={pw2} onChange={(e) => setPw2(e.target.value)}
            autoComplete="new-password" />
        </label>
        {msg && <div className={`notice ${msg.ok ? 'ok' : 'err'}`}>{msg.text}</div>}
        <button className="btn" disabled={busy || !pw || !pw2}>
          {busy ? 'Updating…' : 'Update password'}
        </button>
      </form>
    </div>
  )
}

function Notifications() {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    pushState().then(setState)
  }, [])

  const toggle = async () => {
    setBusy(true)
    setErr(null)
    try {
      if (state === 'on') await disablePush()
      else await enablePush()
      setState(await pushState())
    } catch (e: any) {
      setErr(e.message)
    } finally {
      setBusy(false)
    }
  }

  const copy: Record<PushState, string> = {
    on: 'You’ll be alerted when an alarm fires',
    off: 'Get alerted when an alarm fires',
    denied: 'Blocked — allow notifications in browser settings',
    unsupported: 'Not supported on this browser',
    'no-key': 'Not configured (VAPID key missing)',
  }

  return (
    <div className="card">
      <h3>Alerts</h3>
      <div className="spread">
        <div className="row" style={{ gap: 13, flex: 1, minWidth: 0 }}>
          <span className={`dotmark ${state === 'on' ? 'blue' : ''}`}><IconBell s={17} /></span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>Alarm notifications</div>
            <div className="muted" style={{ fontSize: 12.5 }}>
              {state ? copy[state] : 'Checking…'}
            </div>
          </div>
        </div>
        <button
          className={`btn sm ${state === 'on' ? 'ghost' : ''}`}
          onClick={toggle}
          disabled={busy || !state || ['denied', 'unsupported', 'no-key'].includes(state)}
        >
          {busy ? '…' : state === 'on' ? 'Turn off' : 'Turn on'}
        </button>
      </div>
      {err && <div className="notice err" style={{ marginBottom: 0 }}>{err}</div>}
    </div>
  )
}

function AppInfo() {
  const installed =
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as any).standalone === true

  return (
    <div className="card">
      <h3>App</h3>
      <div className="list" style={{ margin: '0 -20px -20px' }}>
        <div className="list-row">
          <span className="dotmark"><IconBox s={17} /></span>
          <div className="grow"><div className="t1">Installed</div></div>
          <div className="rt muted">{installed ? 'Yes' : 'Running in browser'}</div>
        </div>
        <div className="list-row">
          <span className="dotmark"><IconBell s={17} /></span>
          <div className="grow"><div className="t1">Notifications</div></div>
          <div className="rt muted">
            {typeof Notification !== 'undefined' ? Notification.permission : 'n/a'}
          </div>
        </div>
      </div>
    </div>
  )
}

export default function Profile() {
  const { logout, name, email } = useAuth()

  return (
    <div>
      <h1 className="page-title">Profile</h1>
      <p className="page-sub">{name || email}</p>

      <DisplayName />
      <Notifications />
      <ChangePassword />
      <AppInfo />

      <button className="btn ghost block" onClick={logout}>
        <IconLogout s={18} />
        Sign out
      </button>
    </div>
  )
}

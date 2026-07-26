import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useAuth } from '../auth'
import { enablePush, disablePush, pushState, PushState } from '../push'
import {
  IconPin, IconPulse, IconSettings, IconLogout, IconChevron, IconBell, IconImage, IconUser,
} from '../components/Icons'

const rows = [
  { to: '/profile', label: 'Profile', sub: 'Name, password, alerts', Icon: IconUser },
  { to: '/gps', label: 'Location', sub: 'Geofence & anti-move', Icon: IconPin },
  { to: '/activity?tab=photos', label: 'Photos', sub: 'Captured images', Icon: IconImage },
  { to: '/diagnostics', label: 'Diagnostics', sub: 'Cloud, MQTT & state', Icon: IconPulse },
  { to: '/settings', label: 'Settings', sub: 'Thresholds & behaviour', Icon: IconSettings },
]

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
    on: 'You’ll get an alert when an alarm fires',
    off: 'Get alerted when an alarm fires',
    denied: 'Blocked — enable notifications in browser settings',
    unsupported: 'Not supported on this browser',
    'no-key': 'Not configured yet (VAPID key missing)',
  }

  return (
    <div className="card">
      <h3>Alerts</h3>
      <div className="spread">
        <div className="row" style={{ gap: 13, flex: 1, minWidth: 0 }}>
          <span className={`dotmark ${state === 'on' ? 'blue' : ''}`}><IconBell s={17} /></span>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600 }}>Alarm notifications</div>
            <div className="t2 muted" style={{ fontSize: 12.5 }}>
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

export default function More() {
  const { logout, email } = useAuth()

  return (
    <div>
      <h1 className="page-title">More</h1>
      <p className="page-sub">{email}</p>

      <Notifications />

      <div className="card flush">
        {rows.map(({ to, label, sub, Icon }) => (
          <Link className="navrow" key={to} to={to}>
            <span className="dotmark"><Icon s={17} /></span>
            <span className="grow">
              <span style={{ display: 'block', fontWeight: 600 }}>{label}</span>
              <span className="t2 muted" style={{ fontSize: 12.5 }}>{sub}</span>
            </span>
            <IconChevron s={17} className="chev" />
          </Link>
        ))}
      </div>

      <button className="btn ghost block" onClick={logout}>
        <IconLogout s={18} />
        Sign out
      </button>
    </div>
  )
}

import { useEffect } from 'react'
import { NavLink, Outlet, useLocation, Link } from 'react-router-dom'
import { useAuth } from '../auth'
import { useLive } from './useLive'
import { api } from '../api'
import InstallBanner from './InstallBanner'
import PullToRefresh from './PullToRefresh'
import {
  IconHome, IconCamera, IconKey, IconActivity, IconMore, IconBell, IconRefresh,
  IconBox, IconPin, IconPulse, IconSettings, IconLogout,
} from './Icons'

/** Primary destinations — 5 slots, mirrored in the bottom nav. */
const primary = [
  { to: '/', label: 'Home', Icon: IconHome },
  { to: '/camera', label: 'Camera', Icon: IconCamera },
  { to: '/otp', label: 'OTP', Icon: IconKey },
  { to: '/activity', label: 'Activity', Icon: IconActivity },
  { to: '/more', label: 'More', Icon: IconMore },
]

/** Desktop has room for the full tree, so `More` is expanded inline. */
const desktopNav = [
  { to: '/', label: 'Home', Icon: IconHome },
  { to: '/camera', label: 'Live Camera', Icon: IconCamera },
  { to: '/otp', label: 'Access Codes', Icon: IconKey },
  { to: '/activity', label: 'Activity', Icon: IconActivity },
  { to: '/gps', label: 'Location', Icon: IconPin },
  { to: '/diagnostics', label: 'Diagnostics', Icon: IconPulse },
  { to: '/settings', label: 'Settings', Icon: IconSettings },
]

export default function Layout() {
  const { logout, email, name } = useAuth()
  const { pathname } = useLocation()
  const health = useLive(() => api.health(), ['device_state'])
  const alarm = health.data?.state === 'ALARM'
  const offline = !!health.data?.offline
  const initial = (name || email || '?').charAt(0).toUpperCase()

  // Badge the installed app's icon while an alarm stands, so a glance at the
  // home screen shows something is wrong without opening the app.
  useEffect(() => {
    const nav = navigator as any
    if (!nav.setAppBadge) return
    if (alarm) nav.setAppBadge(1).catch(() => {})
    else nav.clearAppBadge?.().catch(() => {})
  }, [alarm])

  return (
    <div className="shell">
      <aside className="sidebar">
        <Link className="brand" to="/">
          <span className="brand-mark"><IconBox s={17} /></span>
          <span>Parcel Locker</span>
        </Link>
        <nav className="nav">
          {desktopNav.map(({ to, label, Icon }) => (
            <NavLink key={to} to={to} end={to === '/'}>
              <Icon s={18} />
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="spacer" />
        <button className="logout" onClick={logout}>
          <IconLogout s={18} />
          <span>Sign out</span>
        </button>
      </aside>

      <div style={{ flex: 1, minWidth: 0 }}>
        <header className="appbar">
          <Link className="brand" to="/" aria-label="Home">
            <span className="brand-mark"><IconBox s={17} /></span>
            <span>Parcel Locker</span>
          </Link>
          <span className="spacer" />
          {offline && (
            <span className="pill mute" title="No heartbeat from the Pi">
              <span className="led" />
              Offline
            </span>
          )}
          <button
            className="icon-btn"
            onClick={() => health.refresh()}
            aria-label="Refresh"
            title="Refresh"
          >
            <IconRefresh s={19} className={health.loading ? 'spin' : undefined} />
          </button>
          <NavLink
            to="/activity"
            className="icon-btn"
            aria-label={alarm ? 'Alarm active' : 'Activity'}
          >
            <IconBell s={19} />
            {alarm && <span className="badge-dot" />}
          </NavLink>
          <NavLink to="/profile" className="avatar" aria-label="Your profile">
            {initial}
          </NavLink>
        </header>

        <main className="main">
          <PullToRefresh onRefresh={() => health.refresh()}>
            <Outlet />
          </PullToRefresh>
        </main>
      </div>

      <nav className="botnav">
        {primary.map(({ to, label, Icon }) => {
          const active = to === '/' ? pathname === '/' : pathname.startsWith(to)
          return (
            <NavLink key={to} to={to} end={to === '/'} className={active ? 'active' : ''}>
              <span className="navicon">
                <Icon s={20} />
              </span>
              <span>{label}</span>
              {to === '/activity' && alarm && <span className="alarm-dot" />}
            </NavLink>
          )
        })}
      </nav>

      <InstallBanner />
    </div>
  )
}

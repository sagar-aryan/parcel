import { NavLink, Outlet, useLocation } from 'react-router-dom'
import { useAuth } from '../auth'
import { useLive } from './useLive'
import { api } from '../api'
import InstallBanner from './InstallBanner'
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
  const { logout, email } = useAuth()
  const { pathname } = useLocation()
  const health = useLive(() => api.health(), ['device_state'])
  const alarm = health.data?.state === 'ALARM'
  const offline = !!health.data?.offline
  const initial = (email || '?').charAt(0).toUpperCase()

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark"><IconBox s={17} /></span>
          <span>Parcel Locker</span>
        </div>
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
          <span className="brand">
            <span className="brand-mark"><IconBox s={17} /></span>
            <span>Parcel Locker</span>
          </span>
          <span className="spacer" />
          {offline && (
            <span className="pill amber" title="No heartbeat from the Pi">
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
          <NavLink to="/more" className="avatar" aria-label="Account">
            {initial}
          </NavLink>
        </header>

        <main className="main">
          <Outlet />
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

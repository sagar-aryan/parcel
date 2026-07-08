import { NavLink, Outlet } from 'react-router-dom'
import { useAuth } from '../auth'

const links = [
  ['/', 'Home', 'home'],
  ['/otp', 'OTP', 'otp'],
  ['/camera', 'Live Camera', 'camera'],
  ['/gps', 'GPS', 'gps'],
  ['/events', 'Events', 'events'],
  ['/photos', 'Photos', 'photos'],
  ['/diagnostics', 'Diagnostics', 'diag'],
  ['/settings', 'Settings', 'settings'],
] as const

export default function Layout() {
  const { logout } = useAuth()
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="dot" />
          <span>Parcel Locker</span>
        </div>
        <nav className="nav">
          {links.map(([to, label]) => (
            <NavLink key={to} to={to} end={to === '/'}>
              <span>{label}</span>
            </NavLink>
          ))}
        </nav>
        <div className="spacer" />
        <button className="logout" onClick={logout}>
          Sign out
        </button>
      </aside>
      <main className="main">
        <Outlet />
      </main>
    </div>
  )
}

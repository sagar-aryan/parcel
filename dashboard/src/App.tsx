import { Routes, Route, Navigate } from 'react-router-dom'
import { ReactNode } from 'react'
import { useAuth } from './auth'
import Layout from './components/Layout'
import Login from './pages/Login'
import Home from './pages/Home'
import Otp from './pages/Otp'
import Activity from './pages/Activity'
import More from './pages/More'
import Profile from './pages/Profile'
import Gps from './pages/Gps'
import Camera from './pages/Camera'
import Diagnostics from './pages/Diagnostics'
import Settings from './pages/Settings'

function Protected({ children }: { children: ReactNode }) {
  const { authed } = useAuth()
  return authed ? <>{children}</> : <Navigate to="/login" replace />
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route path="/" element={<Home />} />
        <Route path="/otp" element={<Otp />} />
        <Route path="/camera" element={<Camera />} />
        <Route path="/activity" element={<Activity />} />
        <Route path="/more" element={<More />} />
        <Route path="/profile" element={<Profile />} />
        <Route path="/gps" element={<Gps />} />
        <Route path="/diagnostics" element={<Diagnostics />} />
        <Route path="/settings" element={<Settings />} />
        {/* Events and Photos merged into Activity */}
        <Route path="/events" element={<Navigate to="/activity" replace />} />
        <Route path="/photos" element={<Navigate to="/activity?tab=photos" replace />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

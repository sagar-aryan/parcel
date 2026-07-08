import { Routes, Route, Navigate } from 'react-router-dom'
import { ReactNode } from 'react'
import { useAuth } from './auth'
import Layout from './components/Layout'
import Login from './pages/Login'
import Home from './pages/Home'
import Otp from './pages/Otp'
import Events from './pages/Events'
import Gps from './pages/Gps'
import Camera from './pages/Camera'
import Photos from './pages/Photos'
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
        <Route path="/events" element={<Events />} />
        <Route path="/gps" element={<Gps />} />
        <Route path="/camera" element={<Camera />} />
        <Route path="/photos" element={<Photos />} />
        <Route path="/diagnostics" element={<Diagnostics />} />
        <Route path="/settings" element={<Settings />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

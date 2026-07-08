const CAM_BASE: string = (import.meta as any).env?.VITE_CAMERA_BASE || ''

export default function Camera() {
  return (
    <div>
      <h1 className="page-title">Live Camera</h1>
      <p className="page-sub">Realtime view from the two USB webcams on the Pi.</p>

      <div className="cam-grid">
        {['cam0', 'cam1'].map((cam) => (
          <div className="cam-tile" key={cam}>
            {CAM_BASE ? (
              <video
                autoPlay
                muted
                playsInline
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                src={`${CAM_BASE}/${cam}/whep`}
              />
            ) : (
              <div>
                <div style={{ fontWeight: 600, marginBottom: 6 }}>{cam.toUpperCase()}</div>
                <div>Stream not configured yet</div>
                <div style={{ fontSize: 13, marginTop: 8 }}>
                  Plug in the webcams, then MediaMTX (WebRTC) + the Cloudflare tunnel
                  provide the live feed. Set <code className="mono">VITE_CAMERA_BASE</code>.
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

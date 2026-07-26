// Supabase data layer. The dashboard reads the Pi's mirrored tables and issues
// actions by inserting rows into the `commands` bus, which the Pi executes and
// writes a result back to. No direct connection to the Pi — Vercel-ready.
import { supabase } from './supabase'

const SUPA_URL: string = (import.meta as any).env?.VITE_SUPABASE_URL || ''

function fmt(s: string | null): string | null {
  if (!s) return s
  const d = new Date(s)
  return isNaN(d.getTime()) ? s : d.toLocaleString()
}
function detailStr(d: any): string | null {
  if (d == null) return null
  return typeof d === 'string' ? d : JSON.stringify(d)
}

/** Insert a command, then resolve the instant the Pi writes the result back
 *  (Supabase Realtime on the row) — with a backup poll + timeout as a safety net. */
async function runCommand(type: string, payload: Record<string, any> = {}): Promise<any> {
  const { data, error } = await supabase
    .from('commands')
    .insert({ type, payload })
    .select('id')
    .single()
  if (error) throw new Error(error.message)
  const id = data.id

  return new Promise((resolve, reject) => {
    let done = false
    const settle = (fn: () => void) => {
      if (done) return
      done = true
      supabase.removeChannel(ch)
      clearInterval(poll)
      clearTimeout(timer)
      fn()
    }
    const handle = (row: any) => {
      if (!row || !row.status || row.status === 'pending') return
      if (row.status === 'error') settle(() => reject(new Error(row.result?.error || 'command failed')))
      else settle(() => resolve(row.result || {}))
    }
    const ch = supabase
      .channel('cmd-' + id)
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'commands', filter: `id=eq.${id}` },
        (p: any) => handle(p.new),
      )
      .subscribe()
    const poll = setInterval(async () => {
      const { data: row } = await supabase.from('commands').select('status,result').eq('id', id).single()
      handle(row)
    }, 1500)
    const timer = setTimeout(
      () => settle(() => reject(new Error('command timed out — is the Pi online?'))),
      15000,
    )
  })
}

export interface OtpRow {
  id: number; courier: string | null; label: string | null; status: string
  attempts: number; created_at: string | null; expires_at: string | null; consumed_at: string | null
}
export interface EventRow {
  id: number; type: string; state: string | null; detail: string | null; created_at: string
}
export interface GpsRow {
  id: number; lat: number | null; lng: number | null; accuracy: number | null
  moved: number | boolean; recorded_at: string
}
export interface PhotoRow {
  id: number; event_id: number | null; path: string; bytes: number
  camera: string | null; taken_at: string; uploaded: number | boolean
}
export interface Setting { key: string; value: string }

async function health() {
  const { data, error } = await supabase.from('device_state').select('*').eq('id', 1).single()
  if (error) throw new Error(error.message)
  return { ok: true, state: data.state as string, mqtt: !!data.mqtt, updated_at: data.updated_at as string }
}

export const api = {
  base: SUPA_URL,
  health,
  async state() {
    const h = await health()
    return { state: h.state }
  },
  async events(limit = 50): Promise<EventRow[]> {
    const { data, error } = await supabase
      .from('events').select('*').order('id', { ascending: false }).limit(limit)
    if (error) throw new Error(error.message)
    return data.map((r: any) => ({ ...r, detail: detailStr(r.detail), created_at: fmt(r.created_at)! }))
  },
  async gps(limit = 50): Promise<GpsRow[]> {
    const { data, error } = await supabase
      .from('gps').select('*').order('id', { ascending: false }).limit(limit)
    if (error) throw new Error(error.message)
    return data.map((r: any) => ({ ...r, recorded_at: fmt(r.recorded_at)! }))
  },
  async listOtp(): Promise<OtpRow[]> {
    const { data, error } = await supabase.from('otp').select('*').order('id', { ascending: false })
    if (error) throw new Error(error.message)
    return data.map((r: any) => ({
      ...r, created_at: fmt(r.created_at), expires_at: fmt(r.expires_at), consumed_at: fmt(r.consumed_at),
    }))
  },
  async photos(limit = 60): Promise<PhotoRow[]> {
    const { data, error } = await supabase
      .from('photos').select('*').order('id', { ascending: false }).limit(limit)
    if (error) throw new Error(error.message)
    return data.map((r: any) => ({ ...r, taken_at: fmt(r.taken_at)! }))
  },
  /** ICE servers for the live camera. The Pi publishes short-lived TURN
   *  credentials here; without them WebRTC media only works on the locker's
   *  own LAN. Falls back to plain STUN so the LAN case still works. */
  async iceServers(): Promise<RTCIceServer[]> {
    const fallback: RTCIceServer[] = [{ urls: 'stun:stun.l.google.com:19302' }]
    const { data, error } = await supabase
      .from('turn_credentials').select('ice_servers').eq('id', 1).maybeSingle()
    if (error || !data?.ice_servers) return fallback
    const list = data.ice_servers as RTCIceServer[]
    return Array.isArray(list) && list.length > 0 ? list : fallback
  },
  async settings(): Promise<Setting[]> {
    const { data, error } = await supabase.from('settings').select('key,value').order('key')
    if (error) throw new Error(error.message)
    return data as Setting[]
  },
  // ---- actions via the command bus ----
  createOtp: (b: { code?: string; courier?: string; label?: string; ttl_min?: number }) =>
    runCommand('create_otp', b),
  verifyOtp: (code: string) => runCommand('verify_otp', { code }),
  unlock: () => runCommand('unlock'),
  clearAlarm: () => runCommand('clear_alarm'),
  cancelOtp: (id: number) => runCommand('cancel_otp', { id }),
  putSetting: (key: string, value: string) => runCommand('set_setting', { key, value }),
  setOrigin: (b: { lat?: number; lng?: number }) => runCommand('set_origin', b),
}

/* Web Push subscription management.
 *
 * The Pi (cloud_sync) is the sender: when it mirrors a new `alarm` event it
 * reads the rows in `push_subscriptions` and delivers a Web Push message
 * signed with the VAPID private key. This keeps the whole path first-party —
 * no third-party push service account, no Edge Function to deploy.
 *
 * iOS note: Safari only allows push for a PWA that has been added to the home
 * screen, so `enablePush` will fail in the normal browser tab there. */
import { supabase } from './supabase'

const VAPID_PUBLIC: string = (import.meta as any).env?.VITE_VAPID_PUBLIC_KEY || ''

export type PushState = 'unsupported' | 'no-key' | 'denied' | 'off' | 'on'

function urlB64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4))
    .replace(/-/g, '+')
    .replace(/_/g, '/')
  const raw = atob(padded)
  const arr = new Uint8Array(new ArrayBuffer(raw.length))
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i)
  return arr
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
}

export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (!VAPID_PUBLIC) return 'no-key'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  return sub ? 'on' : 'off'
}

export async function enablePush(): Promise<void> {
  if (!pushSupported()) throw new Error('Push is not supported on this browser')
  if (!VAPID_PUBLIC) throw new Error('VITE_VAPID_PUBLIC_KEY is not set')

  const permission = await Notification.requestPermission()
  if (permission !== 'granted') throw new Error('Notification permission was not granted')

  const reg = await navigator.serviceWorker.ready
  const sub =
    (await reg.pushManager.getSubscription()) ||
    (await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlB64ToUint8Array(VAPID_PUBLIC),
    }))

  const json: any = sub.toJSON()
  const { data: userData } = await supabase.auth.getUser()
  const { error } = await supabase.from('push_subscriptions').upsert(
    {
      endpoint: json.endpoint,
      p256dh: json.keys.p256dh,
      auth: json.keys.auth,
      user_id: userData.user?.id ?? null,
      user_agent: navigator.userAgent.slice(0, 300),
    },
    { onConflict: 'endpoint' },
  )
  if (error) throw new Error(error.message)
}

export async function disablePush(): Promise<void> {
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  const endpoint = sub.endpoint
  await sub.unsubscribe()
  await supabase.from('push_subscriptions').delete().eq('endpoint', endpoint)
}

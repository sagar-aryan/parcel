/// <reference lib="webworker" />
/* Parcel Locker service worker.
 *
 * Two jobs:
 *   1. Precache the app shell so the installed PWA opens instantly (and at all
 *      when the network is flaky).
 *   2. Receive Web Push alarm alerts sent by the Pi's cloud_sync worker.
 */
import { precacheAndRoute, cleanupOutdatedCaches } from 'workbox-precaching'
import { clientsClaim } from 'workbox-core'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

interface AlarmPayload {
  title?: string
  body?: string
  tag?: string
  url?: string
}

self.addEventListener('push', (event: PushEvent) => {
  let p: AlarmPayload = {}
  try {
    p = event.data ? event.data.json() : {}
  } catch {
    p = { body: event.data?.text() }
  }

  const title = p.title || 'Parcel Locker'
  const options: NotificationOptions = {
    body: p.body || 'Alarm triggered',
    icon: '/icon-192.png',
    badge: '/icon-192-maskable.png',
    // Same tag collapses repeats of one incident instead of stacking alerts.
    tag: p.tag || 'alarm',
    renotify: true,
    requireInteraction: true,
    vibrate: [200, 100, 200, 100, 200],
    data: { url: p.url || '/' },
  } as NotificationOptions

  event.waitUntil(self.registration.showNotification(title, options))
})

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close()
  const url = (event.notification.data && event.notification.data.url) || '/'

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const c of list) {
        if ('focus' in c) {
          ;(c as WindowClient).navigate(url)
          return (c as WindowClient).focus()
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})

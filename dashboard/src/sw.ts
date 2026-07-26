/// <reference lib="webworker" />
/* Parcel Locker service worker.
 *
 * Two jobs:
 *   1. Precache the app shell so the installed PWA opens instantly (and at all
 *      when the network is flaky).
 *   2. Receive Web Push alarm alerts sent by the Pi's cloud_sync worker.
 */
import {
  precacheAndRoute, cleanupOutdatedCaches, createHandlerBoundToURL,
} from 'workbox-precaching'
import { clientsClaim } from 'workbox-core'
import { registerRoute, NavigationRoute } from 'workbox-routing'
import { CacheFirst } from 'workbox-strategies'
import { ExpirationPlugin } from 'workbox-expiration'

declare const self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>
}

self.skipWaiting()
clientsClaim()
cleanupOutdatedCaches()
precacheAndRoute(self.__WB_MANIFEST)

/** SPA navigation fallback. react-router owns /camera, /otp, /profile … which
 *  are not files, so every navigation must be answered with the precached
 *  index.html. `generateSW` adds this automatically; `injectManifest` does not,
 *  so without it a refresh on a sub-page fell through to the network. */
registerRoute(
  new NavigationRoute(createHandlerBoundToURL('index.html'), {
    denylist: [/^\/api\//, /\/[^/?]+\.[^/]+$/],   // let real files and APIs through
  }),
)

/** Captured photos, so an already-viewed image still opens offline.
 *  Signed URLs carry a one-time token in the query string, so the same picture
 *  arrives under a different URL each time — cache by path only, or every
 *  request would miss. */
registerRoute(
  ({ url }) => url.pathname.includes('/storage/v1/object/sign/parcel-photos/'),
  new CacheFirst({
    cacheName: 'parcel-photos',
    plugins: [
      {
        cacheKeyWillBeUsed: async ({ request }) =>
          new URL(request.url).origin + new URL(request.url).pathname,
      },
      new ExpirationPlugin({ maxEntries: 200, maxAgeSeconds: 60 * 60 * 24 * 30 }),
    ],
  }),
)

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

  event.waitUntil(
    Promise.all([
      self.registration.showNotification(title, options),
      // Badge the app icon too, so the home screen shows something is wrong
      // even if the notification is swiped away.
      (self.navigator as any).setAppBadge?.(1).catch(() => {}),
    ]),
  )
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

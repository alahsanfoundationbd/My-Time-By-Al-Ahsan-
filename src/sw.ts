/// <reference lib="webworker" />
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { clientsClaim } from 'workbox-core';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

self.skipWaiting();
clientsClaim();
cleanupOutdatedCaches();

const manifestEntries = self.__WB_MANIFEST;
if (Array.isArray(manifestEntries)) {
  precacheAndRoute(manifestEntries);
  // Offline fallback for in-app navigations. API calls are never cached:
  // they always go to the network so stale data can't break production.
  if (manifestEntries.some((e) => {
    const u = typeof e === 'string' ? e : e.url;
    return u === 'index.html' || u === '/index.html';
  })) {
    registerRoute(
      new NavigationRoute(createHandlerBoundToURL('index.html'), {
        denylist: [/^\/api\//],
      })
    );
  }
}

/** Reports to the server that this device displayed / clicked a notification. */
async function sendReceipt(deliveryIdentifier: string | null | undefined, ev: 'displayed' | 'clicked') {
  if (!deliveryIdentifier || !/^[0-9a-f-]{36}$/i.test(deliveryIdentifier)) return;
  try {
    const sub = await self.registration.pushManager.getSubscription();
    await fetch('/api/push/ack', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        deliveryIdentifier,
        event: ev,
        endpoint: sub?.endpoint,
      }),
      keepalive: true,
    });
  } catch {
    // Receipts are best-effort; never block notification display.
  }
}

interface PushPayload {
  title?: string;
  body?: string;
  reminderId?: string | null;
  scheduleId?: string | null;
  deliveryIdentifier?: string;
  url?: string;
  sound?: string;
}

self.addEventListener('push', (event: PushEvent) => {
  let payload: PushPayload = {
    title: 'MyTime Reminder',
    body: 'You have a scheduled reminder.',
    url: '/',
  };

  if (event.data) {
    try {
      const parsed = event.data.json() as PushPayload;
      if (parsed && typeof parsed === 'object') {
        payload = { ...payload, ...parsed };
      }
    } catch {
      const text = event.data.text();
      if (text) payload.body = text;
    }
  }

  const title = payload.title || 'MyTime Reminder';
  const options: NotificationOptions & {
    actions?: Array<{ action: string; title: string }>;
    renotify?: boolean;
  } = {
    body: payload.body || '',
    icon: '/pwa-192x192.png',
    badge: '/pwa-192x192.png',
    tag: payload.deliveryIdentifier || payload.scheduleId || 'mytime-reminder',
    renotify: true,
    requireInteraction: true,
    silent: payload.sound === 'silent',
    data: {
      url: payload.url || '/',
      reminderId: payload.reminderId || null,
      scheduleId: payload.scheduleId || null,
      deliveryIdentifier: payload.deliveryIdentifier || null,
    },
    actions: payload.reminderId
      ? [
          { action: 'open', title: 'Open' },
          { action: 'snooze', title: 'Snooze 10m' },
        ]
      : [{ action: 'open', title: 'Open MyTime' }],
  };

  const notifyClients = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then((clientList) => {
      for (const client of clientList) {
        client.postMessage({
          type: 'MYTIME_PUSH_RECEIVED',
          title,
          reminderId: payload.reminderId || null,
          scheduleId: payload.scheduleId || null,
        });
      }
    })
    .catch(() => {});

  event.waitUntil(
    Promise.all([
      self.registration
        .showNotification(title, options)
        .then(() => sendReceipt(payload.deliveryIdentifier, 'displayed')),
      notifyClients,
    ])
  );
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const data = (event.notification.data || {}) as {
    url?: string;
    reminderId?: string | null;
    deliveryIdentifier?: string | null;
  };
  const action = event.action || 'open';

  let targetPath = data.url && data.url.startsWith('/') ? data.url : '/';
  if (action === 'snooze' && data.reminderId) {
    targetPath = `/?action=snooze&reminderId=${encodeURIComponent(data.reminderId)}`;
  }
  const targetUrl = new URL(targetPath, self.location.origin).href;

  event.waitUntil(
    Promise.all([
      sendReceipt(data.deliveryIdentifier, 'clicked'),
      self.clients
        .matchAll({ type: 'window', includeUncontrolled: true })
        .then(async (clientList) => {
          const sameOrigin = clientList.filter((c) => c.url.startsWith(self.location.origin));
          const client = sameOrigin[0] as WindowClient | undefined;
          if (client) {
            await client.focus().catch(() => undefined);
            client.postMessage({
              type: 'MYTIME_NOTIFICATION_CLICK',
              action,
              reminderId: data.reminderId || null,
              url: targetPath,
            });
            return;
          }
          await self.clients.openWindow(targetUrl);
        }),
    ])
  );
});

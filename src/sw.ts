/// <reference lib="webworker" />
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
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
    Promise.all([self.registration.showNotification(title, options), notifyClients])
  );
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const data = (event.notification.data || {}) as {
    url?: string;
    reminderId?: string | null;
  };
  const action = event.action || 'open';

  let targetUrl = data.url || '/';
  if (action === 'snooze' && data.reminderId) {
    targetUrl = `/?action=snooze&reminderId=${encodeURIComponent(data.reminderId)}`;
  }

  event.waitUntil(
    self.clients
      .matchAll({ type: 'window', includeUncontrolled: true })
      .then((clientList) => {
        for (const client of clientList) {
          if ('focus' in client) {
            client.focus();
            client.postMessage({
              type: 'MYTIME_NOTIFICATION_CLICK',
              action,
              reminderId: data.reminderId || null,
              url: targetUrl,
            });
            return;
          }
        }
        return self.clients.openWindow(targetUrl);
      })
  );
});

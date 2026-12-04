import { useCallback, useEffect, useState } from 'react';
import { apiRequest } from '../utils/api';

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

function uint8ArraysEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

async function getReadyRegistrationWithTimeout(
  timeoutMs = 4500
): Promise<ServiceWorkerRegistration | null> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  let existing = await navigator.serviceWorker.getRegistration();
  if (!existing && import.meta.env.PROD) {
    try {
      existing = await navigator.serviceWorker.register('/sw.js');
    } catch {
      // ignore registration fallback error
    }
  }

  const readyPromise = navigator.serviceWorker.ready;
  const timeoutPromise = new Promise<null>((resolve) =>
    window.setTimeout(() => resolve(null), timeoutMs)
  );
  const readyReg = await Promise.race([readyPromise, timeoutPromise]);
  return readyReg || existing || null;
}

export function usePushNotifications(
  vapidPublicKey: string | null,
  onSynced?: () => void
) {
  const supported =
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window;

  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(
    supported ? Notification.permission : 'unsupported'
  );
  const [swReady, setSwReady] = useState(false);
  const [subEndpoint, setSubEndpoint] = useState<string | null>(null);
  const [keyMatches, setKeyMatches] = useState<boolean>(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkExisting = useCallback(async () => {
    if (!supported) return;
    setPermission(Notification.permission);
    try {
      const reg = await getReadyRegistrationWithTimeout(3500);
      if (!reg) {
        setSwReady(false);
        return;
      }
      setSwReady(Boolean(reg.active || reg.installing || reg.waiting));
      const sub = await reg.pushManager.getSubscription();
      setSubEndpoint(sub ? sub.endpoint : null);

      if (sub && vapidPublicKey && sub.options?.applicationServerKey) {
        const existingKey = new Uint8Array(sub.options.applicationServerKey);
        const targetKey = urlBase64ToUint8Array(vapidPublicKey);
        setKeyMatches(uint8ArraysEqual(existingKey, targetKey));
      } else {
        setKeyMatches(true);
      }
    } catch {
      setSwReady(false);
    }
  }, [supported, vapidPublicKey]);

  useEffect(() => {
    void checkExisting();
  }, [checkExisting]);

  const enableAndSubscribe = async (deviceLabel?: string): Promise<boolean> => {
    setError(null);
    if (!supported) {
      setError('Web Push API or Service Worker is not supported in this browser.');
      return false;
    }

    setBusy(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') {
        setError(
          result === 'denied'
            ? 'Notification permission was denied in browser settings.'
            : 'Notification permission prompt was dismissed.'
        );
        return false;
      }

      const reg = await getReadyRegistrationWithTimeout(6000);
      if (!reg) {
        setSwReady(false);
        setError(
          'Service Worker is not active yet. In production HTTPS builds, reload once or ensure /sw.js is served cleanly.'
        );
        return false;
      }
      setSwReady(true);

      if (!vapidPublicKey) {
        setError(
          'Browser permission granted, but VAPID_PUBLIC_KEY is not configured on the server yet. Add VAPID keys in environment secrets to complete Web Push registration.'
        );
        return false;
      }

      const targetKey = urlBase64ToUint8Array(vapidPublicKey);
      let sub = await reg.pushManager.getSubscription();

      // Detect VAPID key rotation and automatically re-subscribe with the current key
      if (sub && sub.options?.applicationServerKey) {
        const existingKey = new Uint8Array(sub.options.applicationServerKey);
        if (!uint8ArraysEqual(existingKey, targetKey)) {
          await sub.unsubscribe().catch(() => {});
          sub = null;
        }
      }

      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: targetKey.buffer as ArrayBuffer,
        });
      }

      const json = sub.toJSON();
      if (!json.endpoint || !json.keys?.p256dh || !json.keys?.auth) {
        throw new Error('Browser produced an incomplete PushSubscription.');
      }

      await apiRequest('/api/push/subscribe', {
        method: 'POST',
        body: JSON.stringify({
          endpoint: json.endpoint,
          keys: {
            p256dh: json.keys.p256dh,
            auth: json.keys.auth,
          },
          device_label:
            deviceLabel ||
            (navigator.userAgent.includes('Android')
              ? 'Android Browser'
              : navigator.userAgent.includes('iPhone')
              ? 'iOS Safari PWA'
              : 'Desktop Browser'),
        }),
      });

      setSubEndpoint(json.endpoint);
      setKeyMatches(true);
      onSynced?.();
      return true;
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Failed to enable push notifications.'
      );
      return false;
    } finally {
      setBusy(false);
    }
  };

  const unsubscribe = async (): Promise<void> => {
    if (!supported) return;
    setBusy(true);
    setError(null);
    try {
      const reg = await getReadyRegistrationWithTimeout(4000);
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      const endpoint = sub?.endpoint || subEndpoint || '';
      if (sub) {
        await sub.unsubscribe();
      }
      await apiRequest('/api/push/unsubscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint }),
      });
      setSubEndpoint(null);
      setKeyMatches(true);
      onSynced?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to unsubscribe.');
    } finally {
      setBusy(false);
    }
  };

  return {
    supported,
    permission,
    swReady,
    subEndpoint,
    keyMatches,
    busy,
    error,
    enableAndSubscribe,
    unsubscribe,
    refresh: checkExisting,
  };
}

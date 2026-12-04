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
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const checkExisting = useCallback(async () => {
    if (!supported) return;
    setPermission(Notification.permission);
    try {
      const reg = await navigator.serviceWorker.ready;
      setSwReady(true);
      const sub = await reg.pushManager.getSubscription();
      setSubEndpoint(sub ? sub.endpoint : null);
    } catch {
      setSwReady(false);
    }
  }, [supported]);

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

      const reg = await navigator.serviceWorker.ready;
      setSwReady(true);

      if (!vapidPublicKey) {
        setError(
          'Browser permission granted, but VAPID_PUBLIC_KEY is not configured on the server yet. Add VAPID keys in environment secrets to complete Web Push registration.'
        );
        return false;
      }

      // Check existing subscription; if key rotated, unsubscribe old and create fresh
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const appServerKey = urlBase64ToUint8Array(vapidPublicKey);
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: appServerKey.buffer as ArrayBuffer,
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
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      const endpoint = sub?.endpoint || subEndpoint || '';
      if (sub) {
        await sub.unsubscribe();
      }
      await apiRequest('/api/push/unsubscribe', {
        method: 'DELETE',
        body: JSON.stringify({ endpoint }),
      });
      setSubEndpoint(null);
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
    busy,
    error,
    enableAndSubscribe,
    unsubscribe,
    refresh: checkExisting,
  };
}

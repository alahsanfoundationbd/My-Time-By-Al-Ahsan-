import React, { useMemo, useState } from 'react';
import { Bell, Play, RefreshCw, Send, Trash2 } from 'lucide-react';
import type {
  DeliveryStatus,
  LanguageCode,
  NotificationLog,
  NotificationSubscription,
  ReminderSchedule,
  SystemCapabilities,
} from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';

interface NotificationCenterViewProps {
  logs: NotificationLog[];
  schedules: ReminderSchedule[];
  subscriptions: NotificationSubscription[];
  capabilities: SystemCapabilities;
  language: LanguageCode;
  pushPermission: NotificationPermission | 'unsupported';
  pushSubEndpoint: string | null;
  pushBusy: boolean;
  pushError: string | null;
  onEnablePush: () => void;
  onUnsubscribePush: () => void;
  onSendTestPush: () => Promise<{ ok: boolean; error?: string }>;
  onDispatchNow: () => Promise<void>;
  onRetrySchedule: (scheduleId: string) => Promise<void>;
  onClearHistory: () => Promise<void>;
}

const FILTERS: Array<'All' | DeliveryStatus> = [
  'All',
  'Sent',
  'Pending',
  'Processing',
  'Failed',
  'Expired',
  'Cancelled',
];

export const NotificationCenterView: React.FC<NotificationCenterViewProps> = ({
  logs,
  schedules,
  subscriptions,
  capabilities,
  language,
  pushPermission,
  pushSubEndpoint,
  pushBusy,
  pushError,
  onEnablePush,
  onUnsubscribePush,
  onSendTestPush,
  onDispatchNow,
  onRetrySchedule,
  onClearHistory,
}) => {
  const t = TRANSLATIONS[language];
  const [filter, setFilter] = useState<'All' | DeliveryStatus>('All');
  const [actionStatus, setActionStatus] = useState<string | null>(null);
  const [runningAction, setRunningAction] = useState(false);

  const combinedItems = useMemo(() => {
    const pendingItems = schedules
      .filter((s) => s.status === 'Pending' || s.status === 'Processing')
      .map((s) => ({
        id: s.id,
        scheduleId: s.id,
        title: `Scheduled Slot (-${s.offset_minutes}m)`,
        message: `Scheduled UTC: ${s.scheduled_at_utc}`,
        scheduled_time_utc: s.scheduled_at_utc,
        delivery_status: s.status,
        provider_accepted: false,
        error_info: s.last_error,
      }));

    const logItems = logs.map((l) => ({
      id: l.id,
      scheduleId: l.schedule_id,
      title: l.title,
      message: l.message,
      scheduled_time_utc: l.scheduled_time_utc,
      delivery_status: l.delivery_status,
      provider_accepted: l.provider_accepted,
      error_info: l.error_info,
    }));

    const all = [...pendingItems, ...logItems];
    if (filter === 'All') return all;
    return all.filter((item) => item.delivery_status === filter);
  }, [logs, schedules, filter]);

  const handleTest = async () => {
    setRunningAction(true);
    setActionStatus(null);
    try {
      const res = await onSendTestPush();
      setActionStatus(
        res.ok
          ? language === 'bn'
            ? 'টেস্ট পুশ নোটিফিকেশন সফলভাবে Push Provider-এ পাঠানো হয়েছে।'
            : 'Test push accepted by Web Push provider.'
          : res.error || 'Test push failed.'
      );
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : 'Test push failed.');
    } finally {
      setRunningAction(false);
    }
  };

  const handleDispatch = async () => {
    setRunningAction(true);
    setActionStatus(null);
    try {
      await onDispatchNow();
      setActionStatus(
        language === 'bn'
          ? 'সার্ভার সিডিউলার চালানো সম্পন্ন হয়েছে।'
          : 'Server notification dispatcher run completed.'
      );
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : 'Dispatch failed.');
    } finally {
      setRunningAction(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Web Push Device & Server Status */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#000000] flex items-center gap-2">
              <Bell className="w-5 h-5 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.notificationStatus}</span>
            </h2>
            <p className="text-xs text-[#000000] font-mono mt-1">
              Permission: {pushPermission} · VAPID:{' '}
              {capabilities.vapidConfigured ? 'Configured' : 'Not Configured'} ·
              Subscriptions: {subscriptions.filter((s) => s.is_active).length}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pushBusy}
              onClick={onEnablePush}
              className="px-4 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer disabled:opacity-60"
            >
              {t.enableNotifications}
            </button>
            {pushSubEndpoint && (
              <button
                type="button"
                disabled={pushBusy}
                onClick={onUnsubscribePush}
                className="px-4 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
              >
                {t.disable}
              </button>
            )}
            <button
              type="button"
              disabled={runningAction}
              onClick={handleTest}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] text-xs font-semibold cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{t.testNotification}</span>
            </button>
            <button
              type="button"
              disabled={runningAction}
              onClick={handleDispatch}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
            >
              <Play className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.dispatchNow}</span>
            </button>
          </div>
        </div>

        {pushPermission === 'denied' && (
          <div className="p-3 rounded-xl border border-[#4A90E2] text-xs text-[#000000]">
            {t.permissionDeniedHelp}
          </div>
        )}
        {(pushError || actionStatus) && (
          <div
            role="status"
            className="p-3 rounded-xl border border-[#4A90E2] text-xs font-medium text-[#000000]"
          >
            {pushError || actionStatus}
          </div>
        )}

        <div className="text-xs text-[#000000] pt-2 border-t border-[#4A90E2]">
          {language === 'bn'
            ? 'নোট: Web Push নোটিফিকেশনের সাউন্ড ব্রাউজার ও অ্যান্ড্রয়েড/iOS সিস্টেম নীতির ওপর নির্ভরশীল; ব্যাকগ্রাউন্ডে কাস্টম অডিও প্লেব্যাক সব ডিভাইসে অনুমোদিত নয় এবং সিস্টেম ডিফল্ট ব্যবহৃত হতে পারে।'
            : 'Note: Notification sound playback in closed-browser Web Push is governed by OS and browser policies; custom audio playback is not guaranteed across all mobile browsers.'}
        </div>
      </section>

      {/* Logs & Delivery Filter */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setFilter(f)}
                className={`px-3 py-1.5 rounded-lg border border-[#4A90E2] text-xs font-semibold cursor-pointer ${
                  filter === f
                    ? 'bg-[#4A90E2] text-[#FFFFFF]'
                    : 'bg-[#FFFFFF] text-[#000000]'
                }`}
              >
                {f}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onClearHistory}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
            <span>{t.clearHistory}</span>
          </button>
        </div>

        {combinedItems.length === 0 ? (
          <p className="text-sm text-[#000000] py-6 text-center">
            {language === 'bn'
              ? 'এই ফিল্টারে কোনো নোটিফিকেশন নেই।'
              : 'No notification entries for this filter.'}
          </p>
        ) : (
          <div className="divide-y divide-[#4A90E2]">
            {combinedItems.map((item) => (
              <div
                key={item.id}
                className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-1">
                  <div className="text-sm font-bold text-[#000000]">
                    {item.title}
                  </div>
                  <div className="text-xs text-[#000000]">{item.message}</div>
                  <div className="text-xs font-mono text-[#000000]">
                    UTC: {item.scheduled_time_utc} · Status:{' '}
                    <span className="font-bold text-[#4A90E2]">
                      {item.delivery_status}
                    </span>
                    {item.provider_accepted ? ' (Push Provider Accepted)' : ''}
                  </div>
                  {item.error_info && (
                    <div className="text-xs font-mono text-[#000000]">
                      Error: {item.error_info}
                    </div>
                  )}
                </div>

                {item.delivery_status === 'Failed' && item.scheduleId && (
                  <button
                    type="button"
                    onClick={() => onRetrySchedule(item.scheduleId!)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] text-xs font-semibold cursor-pointer shrink-0"
                  >
                    <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>{t.retryFailed}</span>
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

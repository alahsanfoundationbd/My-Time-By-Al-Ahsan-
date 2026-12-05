import React, { useMemo, useState } from 'react';
import {
  Activity,
  Bell,
  Clock,
  Play,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type {
  DeliveryStatus,
  LanguageCode,
  NotificationDiagnostics,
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
  diagnostics: NotificationDiagnostics | null;
  language: LanguageCode;
  pushSupported: boolean;
  pushSwReady: boolean;
  pushKeyMatches: boolean;
  pushPermission: NotificationPermission | 'unsupported';
  pushSubEndpoint: string | null;
  pushBusy: boolean;
  pushError: string | null;
  onEnablePush: () => void;
  onUnsubscribePush: () => void;
  onSendTestPush: () => Promise<{ ok: boolean; error?: string }>;
  onScheduleTestReminder: () => Promise<{ ok: boolean; message?: string; error?: string }>;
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
  diagnostics,
  language,
  pushSupported,
  pushSwReady,
  pushKeyMatches,
  pushPermission,
  pushSubEndpoint,
  pushBusy,
  pushError,
  onEnablePush,
  onUnsubscribePush,
  onSendTestPush,
  onScheduleTestReminder,
  onDispatchNow,
  onRetrySchedule,
  onClearHistory,
}) => {
  const t = TRANSLATIONS[language];
  const bn = language === 'bn';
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
          ? bn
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

  const handleScheduleTest = async () => {
    setRunningAction(true);
    setActionStatus(null);
    try {
      const res = await onScheduleTestReminder();
      setActionStatus(
        res.ok
          ? res.message ||
              (bn
                ? '১০ সেকেন্ডের টেস্ট রিমাইন্ডার শিডিউল করা হয়েছে। এরপর "Run Scheduler Now" বা ক্রনের মাধ্যমে এটি ডেলিভারি হবে।'
                : 'Scheduled a +10s test reminder slot. Wait 10s and click Run Scheduler Now (or wait for cron) to test delivery.')
          : res.error || 'Failed to schedule test reminder.'
      );
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : 'Failed to schedule test.');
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
        bn
          ? 'সার্ভার সিডিউলার চালানো সম্পন্ন হয়েছে।'
          : 'Server notification dispatcher run completed.'
      );
    } catch (err) {
      setActionStatus(err instanceof Error ? err.message : 'Dispatch failed.');
    } finally {
      setRunningAction(false);
    }
  };

  const activeSubs = subscriptions.filter((s) => s.is_active);

  return (
    <div className="space-y-6">
      {/* Notification Pipeline Diagnostics */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-base font-bold text-[#000000] flex items-center gap-2">
            <Activity className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
            <span>
              {bn ? 'নোটিফিকেশন পাইপলাইন ডায়াগনস্টিকস' : 'Notification Pipeline Diagnostics'}
            </span>
          </h2>
          <span className="text-xs font-mono text-[#4A90E2]">
            {capabilities.storageMode.toUpperCase()} MODE
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs font-mono">
          <div className="border border-[#4A90E2] rounded-xl p-3">
            <div className="text-[#000000]">Browser Push</div>
            <div className="font-bold text-[#4A90E2] mt-1">
              {pushSupported ? 'Supported' : 'Unsupported'}
            </div>
          </div>
          <div className="border border-[#4A90E2] rounded-xl p-3">
            <div className="text-[#000000]">Permission</div>
            <div className="font-bold text-[#4A90E2] mt-1">{pushPermission}</div>
          </div>
          <div className="border border-[#4A90E2] rounded-xl p-3">
            <div className="text-[#000000]">Service Worker</div>
            <div className="font-bold text-[#4A90E2] mt-1">
              {pushSwReady ? 'Active' : 'Not Active'}
            </div>
          </div>
          <div className="border border-[#4A90E2] rounded-xl p-3">
            <div className="text-[#000000]">VAPID Keys</div>
            <div className="font-bold text-[#4A90E2] mt-1">
              {capabilities.vapidConfigured
                ? pushKeyMatches
                  ? 'Configured'
                  : 'Key Rotated'
                : 'Missing'}
            </div>
          </div>
          <div className="border border-[#4A90E2] rounded-xl p-3">
            <div className="text-[#000000]">Active Devices</div>
            <div className="font-bold text-[#4A90E2] mt-1 tabular-nums">
              {diagnostics?.activeSubscriptionsCount ?? activeSubs.length}
            </div>
          </div>
          <div className="border border-[#4A90E2] rounded-xl p-3">
            <div className="text-[#000000]">Cron Auth</div>
            <div className="font-bold text-[#4A90E2] mt-1">
              {capabilities.cronConfigured ? 'Configured' : 'Missing'}
            </div>
          </div>
        </div>

        {/* Live scheduler health (pg_cron dispatcher) */}
        <div className="rounded-xl border border-[#4A90E2] p-3 text-xs font-mono space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-[#000000]">
              {bn ? 'সিডিউলার অবস্থা' : 'Background Scheduler'}
            </span>
            <span className="font-bold text-[#4A90E2]">
              {!capabilities.cronConfigured
                ? bn
                  ? 'CRON_SECRET নেই'
                  : 'CRON_SECRET missing'
                : !diagnostics?.scheduler
                ? bn
                  ? 'স্থিতি পাওয়া যায়নি (মাইগ্রেশন ০০৬ চালান)'
                  : 'Status unavailable (run migration 006)'
                : diagnostics.scheduler.jobs.length === 0
                ? bn
                  ? 'সিডিউল করা নেই'
                  : 'Not scheduled'
                : diagnostics.scheduler.jobs[0].active
                ? bn
                  ? `সক্রিয় · ${diagnostics.scheduler.jobs[0].schedule}`
                  : `Active · ${diagnostics.scheduler.jobs[0].schedule}`
                : bn
                ? 'নিষ্ক্রিয়'
                : 'Inactive'}
            </span>
          </div>
          {diagnostics?.scheduler?.recentRuns &&
            diagnostics.scheduler.recentRuns.length > 0 && (
              <div className="text-[#000000] truncate">
                {bn ? 'সর্বশেষ রান' : 'Last run'}:{' '}
                {diagnostics.scheduler.recentRuns[0].status} ·{' '}
                {diagnostics.scheduler.recentRuns[0].start_time}
              </div>
            )}
          {capabilities.storageMode === 'supabase' &&
            (!diagnostics?.scheduler || diagnostics.scheduler.jobs.length === 0) && (
              <div className="text-[#000000] leading-relaxed">
                {bn
                  ? 'Supabase SQL Editor-এ migration 006 চালিয়ে একবার mytime_configure_scheduler(url, CRON_SECRET) কল করুন।'
                  : 'In Supabase SQL Editor run migration 006, then call mytime_configure_scheduler(url, CRON_SECRET) once.'}
              </div>
            )}
        </div>

        {!pushKeyMatches && (
          <div className="p-3 rounded-xl border-2 border-[#000000] text-xs font-semibold text-[#000000]">
            {bn
              ? 'সার্ভারের VAPID Key পরিবর্তিত হয়েছে। নিচের "নোটিফিকেশন চালু করুন" বাটনে ক্লিক করে ব্রাউজার সাবস্ক্রিপশন রিফ্রেশ করুন।'
              : 'Server VAPID public key differs from this browser subscription. Click Enable Notifications below to re-subscribe cleanly.'}
          </div>
        )}
      </section>

      {/* Web Push Device & Action Controls */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold text-[#000000] flex items-center gap-2">
              <Bell className="w-5 h-5 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.notificationStatus}</span>
            </h2>
            <p className="text-xs text-[#000000] font-mono mt-1">
              Pending Slots: {diagnostics?.pendingSchedulesCount ?? schedules.filter((s) => s.status === 'Pending').length} ·
              Sent (24h): {diagnostics?.sentLast24hCount ?? 0} ·
              Failed: {diagnostics?.failedSchedulesCount ?? 0}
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
              onClick={handleScheduleTest}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
            >
              <Clock className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
              <span>{bn ? '১০ সেকেন্ডের টেস্ট শিডিউল' : 'Schedule +10s Test'}</span>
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
            className="p-3 rounded-xl border-2 border-[#4A90E2] text-xs font-medium text-[#000000]"
          >
            {pushError || actionStatus}
          </div>
        )}

        <div className="text-xs text-[#000000] pt-2 border-t border-[#4A90E2]">
          {bn
            ? 'নোট: Web Push নোটিফিকেশনের সাউন্ড ব্রাউজার ও অ্যান্ড্রয়েড/iOS সিস্টেম নীতির ওপর নির্ভরশীল; ব্যাকগ্রাউন্ড ডেলিভারির জন্য সিঙ্গেল Supabase pg_cron সিডিউলার (/api/cron/dispatch) ব্যবহৃত হয়।'
            : 'Note: Closed-browser Web Push delivery uses the single pg_cron -> /api/cron/dispatch pipeline and OS notification sound policies.'}
        </div>
      </section>

      {/* Registered Devices List */}
      {subscriptions.length > 0 && (
        <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#000000]">
            {bn ? 'নিবন্ধিত ডিভাইসসমূহ' : 'Registered Push Devices'} ({subscriptions.length})
          </h3>
          <div className="divide-y divide-[#4A90E2]">
            {subscriptions.map((sub) => (
              <div
                key={sub.id}
                className="py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-mono"
              >
                <div className="min-w-0">
                  <div className="font-bold text-[#000000]">{sub.device_label}</div>
                  <div className="text-[#000000] truncate max-w-md">{sub.endpoint}</div>
                  {sub.failure_reason && (
                    <div className="text-[#000000]">Last failure: {sub.failure_reason}</div>
                  )}
                </div>
                <span className="font-bold text-[#4A90E2]">
                  {sub.is_active ? 'Active' : 'Expired/Inactive'}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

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
            {bn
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

import React, { useEffect, useState } from 'react';
import {
  Bell,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  Moon,
  Plus,
} from 'lucide-react';
import type {
  AppSettings,
  LanguageCode,
  NotificationLog,
  NotificationSubscription,
  PrayerName,
  PrayerSettings,
  PrayerTimeLog,
  Reminder,
  SystemCapabilities,
} from '../types/mytime';
import {
  TRANSLATIONS,
  formatPrayerLabel,
  formatPriorityLabel,
} from '../i18n/translations';
import { getTodayDateInTimezone } from '../utils/timezone';
import type { ActiveTab } from './Layout';

interface DashboardViewProps {
  reminders: Reminder[];
  prayerSettings: PrayerSettings | null;
  prayerLogs: PrayerTimeLog[];
  notificationLogs: NotificationLog[];
  subscriptions: NotificationSubscription[];
  appSettings: AppSettings | null;
  capabilities: SystemCapabilities;
  language: LanguageCode;
  pushPermission: NotificationPermission | 'unsupported';
  pushSubEndpoint: string | null;
  pushBusy: boolean;
  pushError: string | null;
  onEnablePush: () => void;
  onQuickAdd: (payload: {
    title: string;
    due_date: string;
    due_time: string;
  }) => Promise<void>;
  onCompleteReminder: (id: string) => Promise<void>;
  onNavigate: (tab: ActiveTab) => void;
  onEditReminder: (r: Reminder) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  reminders,
  prayerSettings,
  prayerLogs,
  notificationLogs,
  subscriptions,
  appSettings,
  capabilities,
  language,
  pushPermission,
  pushSubEndpoint,
  pushBusy,
  pushError,
  onEnablePush,
  onQuickAdd,
  onCompleteReminder,
  onNavigate,
  onEditReminder,
}) => {
  const t = TRANSLATIONS[language];
  const tz = appSettings?.timezone || 'Asia/Dhaka';
  const [now, setNow] = useState(() => new Date());
  const [quickTitle, setQuickTitle] = useState('');
  const [quickDate, setQuickDate] = useState(() => getTodayDateInTimezone(tz));
  const [quickTime, setQuickTime] = useState('18:00');
  const [adding, setAdding] = useState(false);
  const [quickErr, setQuickErr] = useState<string | null>(null);

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const todayStr = getTodayDateInTimezone(tz, now);
  const formattedClock = new Intl.DateTimeFormat(
    language === 'bn' ? 'bn-BD' : 'en-US',
    {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }
  ).format(now);

  const formattedDate = new Intl.DateTimeFormat(
    language === 'bn' ? 'bn-BD' : 'en-US',
    {
      timeZone: tz,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }
  ).format(now);

  const todayReminders = reminders.filter((r) => r.due_date === todayStr);
  const activePending = reminders.filter(
    (r) => r.status === 'pending' || r.status === 'snoozed'
  );
  const upcomingReminders = activePending
    .filter((r) => r.due_date >= todayStr)
    .slice(0, 6);
  const completedReminders = reminders.filter((r) => r.status === 'completed');
  const nextReminder = upcomingReminders[0] || null;

  const todayTotal = todayReminders.length;
  const todayCompleted = todayReminders.filter(
    (r) => r.status === 'completed'
  ).length;
  const progressPct =
    todayTotal > 0 ? Math.round((todayCompleted / todayTotal) * 100) : 0;

  const activeSubsCount = subscriptions.filter((s) => s.is_active).length;
  const pushReady =
    pushPermission === 'granted' && (Boolean(pushSubEndpoint) || activeSubsCount > 0);

  const prayerOrder: PrayerName[] = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];
  const todayPrayerRows = prayerOrder.map((name) => {
    const log = prayerLogs.find(
      (pt) => pt.prayer_date === todayStr && pt.prayer_name === name
    );
    const fallbackTime = prayerSettings
      ? {
          Fajr: prayerSettings.fajr_time,
          Dhuhr: prayerSettings.dhuhr_time,
          Asr: prayerSettings.asr_time,
          Maghrib: prayerSettings.maghrib_time,
          Isha: prayerSettings.isha_time,
        }[name]
      : '--:--';
    return {
      name,
      azan: log?.azan_time?.slice(0, 5) || fallbackTime.slice(0, 5),
      jamaat: log?.jamaat_time?.slice(0, 5) || '--:--',
      completed: Boolean(log?.completed),
    };
  });

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuickErr(null);
    if (!quickTitle.trim()) return;
    setAdding(true);
    try {
      await onQuickAdd({
        title: quickTitle.trim(),
        due_date: quickDate,
        due_time: quickTime,
      });
      setQuickTitle('');
    } catch (err) {
      setQuickErr(err instanceof Error ? err.message : 'Failed to add reminder.');
    } finally {
      setAdding(false);
    }
  };

  // Ring math for Daily Progress
  const radius = 36;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (progressPct / 100) * circumference;

  return (
    <div className="space-y-6">
      {/* Top Hero Row: Current Date/Time + Next Reminder + Daily Progress */}
      <section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-6 flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-[#4A90E2] mb-1">
                {tz}
              </div>
              <div
                data-testid="live-clock"
                className="text-3xl lg:text-4xl font-bold font-mono text-[#000000] tabular-nums"
              >
                {formattedClock}
              </div>
              <div className="text-sm text-[#000000] mt-1">{formattedDate}</div>
            </div>

            <div className="sm:text-right">
              <span className="text-xs font-semibold text-[#4A90E2]">
                {t.notificationStatus}
              </span>
              <div className="mt-1 flex items-center sm:justify-end gap-2">
                <Bell
                  className="w-4 h-4 text-[#4A90E2]"
                  aria-hidden="true"
                />
                <span className="text-sm font-semibold text-[#000000]">
                  {pushReady
                    ? t.permissionGranted
                    : pushPermission === 'denied'
                    ? t.permissionDenied
                    : t.permissionDefault}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-[#4A90E2] flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-[#4A90E2]">
                {t.nextReminder}
              </div>
              {nextReminder ? (
                <div className="mt-1">
                  <button
                    type="button"
                    onClick={() => onEditReminder(nextReminder)}
                    className="text-left text-base font-bold text-[#000000] hover:underline cursor-pointer"
                  >
                    {nextReminder.title}
                  </button>
                  <div className="text-xs text-[#000000] font-mono mt-0.5">
                    {nextReminder.due_date} · {nextReminder.due_time} ·{' '}
                    {formatPriorityLabel(nextReminder.priority, language)}
                  </div>
                </div>
              ) : (
                <div className="text-sm text-[#000000] mt-1">
                  {t.noNextReminder}
                </div>
              )}
            </div>

            {nextReminder && (
              <button
                type="button"
                onClick={() => onCompleteReminder(nextReminder.id)}
                className="px-4 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {t.complete}
              </button>
            )}
          </div>
        </div>

        {/* Daily Progress Card */}
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-6 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-[#000000]">
              {t.dailyProgress}
            </h2>
            <p className="text-xs text-[#000000] mt-1">
              {todayCompleted} / {todayTotal}{' '}
              {language === 'bn' ? 'আজকে সম্পন্ন' : 'completed today'}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="mt-4 px-3.5 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] text-xs font-semibold cursor-pointer"
            >
              {t.navReminders}
            </button>
          </div>

          <svg width="92" height="92" viewBox="0 0 92 92" aria-label={t.dailyProgress}>
            <circle
              cx="46"
              cy="46"
              r={radius}
              fill="none"
              stroke="#4A90E2"
              strokeOpacity="0.25"
              strokeWidth="8"
            />
            <circle
              cx="46"
              cy="46"
              r={radius}
              fill="none"
              stroke="#4A90E2"
              strokeWidth="8"
              strokeLinecap="round"
              strokeDasharray={circumference}
              strokeDashoffset={dashOffset}
              transform="rotate(-90 46 46)"
            />
            <text
              x="46"
              y="50"
              textAnchor="middle"
              fill="#000000"
              fontSize="16"
              fontWeight="700"
              fontFamily="JetBrains Mono, monospace"
            >
              {progressPct}%
            </text>
          </svg>
        </div>
      </section>

      {/* Notification Setup Banner (if not yet active) */}
      {!pushReady && (
        <section className="border-2 border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <BellRing className="w-6 h-6 text-[#4A90E2] shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-[#000000]">
                {t.enableNotifications}
              </h2>
              <p className="text-xs text-[#000000] mt-1">
                {pushPermission === 'denied'
                  ? t.permissionDeniedHelp
                  : language === 'bn'
                  ? 'ব্রাউজার বন্ধ থাকলেও নির্ধারিত সময়ে পুশ নোটিফিকেশন পেতে অনুমতি সক্রিয় করুন।'
                  : 'Enable Web Push so background reminders reach your device even when the browser is closed.'}
              </p>
              {!capabilities.vapidConfigured && (
                <p className="text-xs font-medium text-[#4A90E2] mt-1">
                  {language === 'bn'
                    ? 'সার্ভারে VAPID Key কনফিগার বাকি রয়েছে (.env / Vercel Secrets)।'
                    : 'Server VAPID keys are not configured yet in environment variables.'}
                </p>
              )}
              {pushError && (
                <p className="text-xs font-semibold text-[#000000] mt-1">
                  {pushError}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={pushBusy}
            onClick={onEnablePush}
            className="px-4 py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60"
          >
            {pushBusy ? '...' : t.enableNotifications}
          </button>
        </section>
      )}

      {/* 4 Key Counters */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-4">
          <div className="text-xs font-medium text-[#000000]">{t.todayReminders}</div>
          <div className="text-2xl font-bold font-mono text-[#4A90E2] mt-1 tabular-nums">
            {todayReminders.length}
          </div>
        </div>
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-4">
          <div className="text-xs font-medium text-[#000000]">{t.upcomingReminders}</div>
          <div className="text-2xl font-bold font-mono text-[#4A90E2] mt-1 tabular-nums">
            {upcomingReminders.length}
          </div>
        </div>
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-4">
          <div className="text-xs font-medium text-[#000000]">{t.completedTasks}</div>
          <div className="text-2xl font-bold font-mono text-[#4A90E2] mt-1 tabular-nums">
            {completedReminders.length}
          </div>
        </div>
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-4">
          <div className="text-xs font-medium text-[#000000]">{t.pendingTasks}</div>
          <div className="text-2xl font-bold font-mono text-[#4A90E2] mt-1 tabular-nums">
            {activePending.length}
          </div>
        </div>
      </section>

      {/* Quick Add Reminder */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5">
        <h2 className="text-base font-bold text-[#000000] mb-3">
          {t.quickAdd}
        </h2>
        {quickErr && (
          <div role="alert" className="mb-3 text-xs font-semibold text-[#000000]">
            {quickErr}
          </div>
        )}
        <form
          onSubmit={handleQuickSubmit}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3"
        >
          <input
            type="text"
            required
            aria-label={t.title}
            placeholder={language === 'bn' ? 'রিমাইন্ডার লিখুন...' : 'Enter reminder title...'}
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            className="sm:col-span-2 px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              required
              aria-label={t.date}
              value={quickDate}
              onChange={(e) => setQuickDate(e.target.value)}
              className="px-2.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
            />
            <input
              type="time"
              required
              aria-label={t.time}
              value={quickTime}
              onChange={(e) => setQuickTime(e.target.value)}
              className="px-2.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={adding}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{adding ? '...' : t.save}</span>
          </button>
        </form>
      </section>

      {/* Main Two-Column Section: Today's & Upcoming Reminders + Today's Prayer Times */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#000000] flex items-center gap-2">
              <Clock className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.upcomingReminders}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="text-xs font-semibold text-[#4A90E2] cursor-pointer"
            >
              {t.all}
            </button>
          </div>

          {upcomingReminders.length === 0 ? (
            <p className="text-sm text-[#000000] py-6 text-center">
              {t.noNextReminder}
            </p>
          ) : (
            <ul className="divide-y divide-[#4A90E2]">
              {upcomingReminders.map((rem) => (
                <li
                  key={rem.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onEditReminder(rem)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-sm font-semibold text-[#000000] truncate">
                      {rem.title}
                    </div>
                    <div className="text-xs text-[#000000] font-mono mt-0.5">
                      {rem.due_date} · {rem.due_time} · {rem.category_name}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompleteReminder(rem.id)}
                    aria-label={`${t.complete} ${rem.title}`}
                    className="px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] text-xs font-semibold cursor-pointer shrink-0"
                  >
                    {t.complete}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Today's Prayer Times */}
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#000000] flex items-center gap-2">
              <Moon className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.todayPrayers}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('prayer')}
              className="text-xs font-semibold text-[#4A90E2] cursor-pointer"
            >
              {t.edit}
            </button>
          </div>

          <div className="divide-y divide-[#4A90E2]">
            {todayPrayerRows.map((p) => (
              <div
                key={p.name}
                className="py-2.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5">
                  <CheckCircle2
                    className={`w-4 h-4 ${
                      p.completed ? 'text-[#4A90E2]' : 'text-[#4A90E2] opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-semibold text-[#000000]">
                    {formatPrayerLabel(p.name, language)}
                  </span>
                </div>
                <div className="text-xs font-mono text-[#000000] tabular-nums">
                  {t.azanTime}: {p.azan} · {t.jamaatTime}: {p.jamaat}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bottom Row: Calendar Overview + Recent Notification History */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#000000] flex items-center gap-2">
              <Calendar className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.calendarOverview}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-semibold text-[#4A90E2] cursor-pointer"
            >
              {t.navCalendar}
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1.5 text-center text-xs">
            {Array.from({ length: 7 }).map((_, idx) => {
              const dt = new Date(now.getTime() + idx * 86_400_000);
              const dateKey = getTodayDateInTimezone(tz, dt);
              const count = reminders.filter(
                (r) => r.due_date === dateKey && r.status !== 'completed'
              ).length;
              const dayNum = dateKey.slice(8, 10);
              const isToday = idx === 0;
              return (
                <button
                  key={dateKey}
                  type="button"
                  onClick={() => onNavigate('calendar')}
                  className={`p-2 rounded-xl border border-[#4A90E2] cursor-pointer ${
                    isToday
                      ? 'bg-[#4A90E2] text-[#FFFFFF]'
                      : 'bg-[#FFFFFF] text-[#000000]'
                  }`}
                >
                  <div className="font-mono font-bold">{dayNum}</div>
                  <div className="text-[10px] font-mono mt-1">{count}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#000000] flex items-center gap-2">
              <Bell className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
              <span>{t.recentNotifications}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-semibold text-[#4A90E2] cursor-pointer"
            >
              {t.all}
            </button>
          </div>

          {notificationLogs.length === 0 ? (
            <p className="text-sm text-[#000000] py-4 text-center">
              {language === 'bn'
                ? 'এখনো কোনো নোটিফিকেশন লগ নেই।'
                : 'No notification logs recorded yet.'}
            </p>
          ) : (
            <ul className="divide-y divide-[#4A90E2]">
              {notificationLogs.slice(0, 4).map((log) => (
                <li key={log.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#000000] truncate">
                      {log.title}
                    </div>
                    <div className="text-xs text-[#000000] truncate">
                      {log.message}
                    </div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-[#4A90E2] shrink-0">
                    {log.delivery_status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
};

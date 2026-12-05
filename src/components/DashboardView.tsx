import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Bell,
  BellRing,
  Calendar,
  CheckCircle2,
  Clock,
  ListTodo,
  Megaphone,
  Moon,
  Plus,
} from 'lucide-react';
import type {
  AppSettings,
  Habit,
  HabitLog,
  LanguageCode,
  NotificationLog,
  NotificationSubscription,
  OverviewSettings,
  OverviewSlide,
  PrayerName,
  PrayerSettings,
  PrayerTimeLog,
  Reminder,
  SystemCapabilities,
  Task,
} from '../types/mytime';
import {
  TRANSLATIONS,
  formatPrayerLabel,
  formatPriorityLabel,
} from '../i18n/translations';
import {
  addDaysToDateString,
  getTodayDateInTimezone,
} from '../utils/timezone';
import type { ActiveTab } from './Layout';
import { OverviewSlider } from './OverviewSlider';
import { computeTaskStats, isTaskOverdue, resolveWidgetOrder } from '../utils/productivity';

interface DashboardViewProps {
  reminders: Reminder[];
  prayerSettings: PrayerSettings | null;
  prayerLogs: PrayerTimeLog[];
  habits: Habit[];
  habitLogs: HabitLog[];
  notificationLogs: NotificationLog[];
  subscriptions: NotificationSubscription[];
  appSettings: AppSettings | null;
  capabilities: SystemCapabilities;
  overviewSlides: OverviewSlide[];
  overviewSettings: OverviewSettings;
  canManageOverview: boolean;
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
  tasks: Task[];
  tasksAvailable: boolean;
  onQuickAddTask: (payload: { title: string; due_date: string | null }) => Promise<void>;
  onToggleTask: (task: Task) => Promise<void>;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  reminders,
  prayerSettings,
  prayerLogs,
  habits,
  habitLogs,
  notificationLogs,
  subscriptions,
  appSettings,
  capabilities,
  overviewSlides,
  overviewSettings,
  canManageOverview,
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
  tasks,
  tasksAvailable,
  onQuickAddTask,
  onToggleTask,
}) => {
  const t = TRANSLATIONS[language];
  const bn = language === 'bn';
  const tz = appSettings?.timezone || 'Asia/Dhaka';
  const [now, setNow] = useState(() => new Date());
  const [quickTitle, setQuickTitle] = useState('');
  const [quickDate, setQuickDate] = useState(() => getTodayDateInTimezone(tz));
  const [quickTime, setQuickTime] = useState('18:00');
  const [adding, setAdding] = useState(false);
  const [quickErr, setQuickErr] = useState<string | null>(null);
  const [taskTitle, setTaskTitle] = useState('');
  const [taskBusy, setTaskBusy] = useState(false);
  const [taskErr, setTaskErr] = useState<string | null>(null);
  const [statsPeriod, setStatsPeriod] = useState<'daily' | 'weekly' | 'monthly'>('weekly');

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const todayStr = getTodayDateInTimezone(tz, now);
  const nowIso = now.toISOString();

  const formattedClock = new Intl.DateTimeFormat(
    bn ? 'bn-BD' : 'en-US',
    {
      timeZone: tz,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true,
    }
  ).format(now);

  const formattedDate = new Intl.DateTimeFormat(
    bn ? 'bn-BD' : 'en-US',
    {
      timeZone: tz,
      weekday: 'long',
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    }
  ).format(now);

  // Core Reminder Metrics
  const totalReminders = reminders.length;
  const todayReminders = reminders.filter((r) => r.due_date === todayStr);
  const activePending = reminders.filter(
    (r) => r.status === 'pending' || r.status === 'snoozed'
  );
  const overdueReminders = activePending.filter((r) => r.due_at_utc < nowIso);
  const upcomingReminders = activePending.filter(
    (r) => r.due_at_utc >= nowIso
  );
  const completedReminders = reminders.filter((r) => r.status === 'completed');
  const nextReminder = upcomingReminders[0] || activePending[0] || null;

  const todayTotal = todayReminders.length;
  const todayCompleted = todayReminders.filter(
    (r) => r.status === 'completed'
  ).length;
  const progressPct =
    todayTotal > 0 ? Math.round((todayCompleted / todayTotal) * 100) : 0;

  const overallCompletionRate =
    totalReminders > 0
      ? Math.round((completedReminders.length / totalReminders) * 100)
      : 0;

  // Important Reminders (Overdue or High Priority pending/snoozed)
  const importantReminders = useMemo(() => {
    return activePending
      .filter((r) => r.priority === 'high' || r.due_at_utc < nowIso)
      .sort((a, b) => {
        const aOver = a.due_at_utc < nowIso ? 0 : 1;
        const bOver = b.due_at_utc < nowIso ? 0 : 1;
        if (aOver !== bOver) return aOver - bOver;
        return a.due_at_utc.localeCompare(b.due_at_utc);
      })
      .slice(0, 5);
  }, [activePending, nowIso]);

  // Daily / Weekly / Monthly Statistics & Productivity Analytics
  const periodStats = useMemo(() => {
    const daysBack = statsPeriod === 'daily' ? 0 : statsPeriod === 'weekly' ? 6 : 29;
    const startDate = addDaysToDateString(todayStr, -daysBack);
    const inPeriod = reminders.filter(
      (r) => r.due_date >= startDate && r.due_date <= todayStr
    );
    const periodCompleted = inPeriod.filter((r) => r.status === 'completed').length;
    const periodPending = inPeriod.filter(
      (r) => r.status === 'pending' || r.status === 'snoozed'
    ).length;
    const periodRate =
      inPeriod.length > 0 ? Math.round((periodCompleted / inPeriod.length) * 100) : 0;

    const periodPrayers = prayerLogs.filter(
      (p) => p.prayer_date >= startDate && p.prayer_date <= todayStr
    );
    const prayersDone = periodPrayers.filter((p) => p.completed).length;
    const prayerRate =
      periodPrayers.length > 0
        ? Math.round((prayersDone / periodPrayers.length) * 100)
        : 0;

    const activeHabits = habits.filter((h) => h.is_active).length;
    const periodHabitLogs = habitLogs.filter(
      (hl) => hl.log_date >= startDate && hl.log_date <= todayStr && hl.completed
    ).length;
    const expectedHabits = activeHabits * (daysBack + 1);
    const habitRate =
      expectedHabits > 0
        ? Math.min(100, Math.round((periodHabitLogs / expectedHabits) * 100))
        : 0;

    return {
      total: inPeriod.length,
      completed: periodCompleted,
      pending: periodPending,
      completionRate: periodRate,
      prayerRate,
      habitRate,
      prayersDone,
      periodHabitLogs,
    };
  }, [statsPeriod, todayStr, reminders, prayerLogs, habits, habitLogs]);

  // 7-day activity chart data (last 7 days ending today)
  const sevenDaySeries = useMemo(() => {
    return Array.from({ length: 7 }).map((_, i) => {
      const dateStr = addDaysToDateString(todayStr, i - 6);
      const dayTotal = reminders.filter((r) => r.due_date === dateStr).length;
      const dayDone = reminders.filter(
        (r) => r.due_date === dateStr && r.status === 'completed'
      ).length;
      return {
        date: dateStr,
        label: dateStr.slice(8, 10),
        total: dayTotal,
        completed: dayDone,
      };
    });
  }, [todayStr, reminders]);

  const maxChartValue = Math.max(
    1,
    ...sevenDaySeries.map((d) => Math.max(d.total, d.completed))
  );

  // Category distribution for Analytics
  const categoryStats = useMemo(() => {
    const map = new Map<string, { total: number; completed: number }>();
    for (const r of reminders) {
      const key = r.category_name || 'General';
      const entry = map.get(key) || { total: 0, completed: 0 };
      entry.total += 1;
      if (r.status === 'completed') entry.completed += 1;
      map.set(key, entry);
    }
    return Array.from(map.entries())
      .map(([name, counts]) => ({ name, ...counts }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 4);
  }, [reminders]);

  // Recent Activity Feed (merges completions, creations, prayers, notifications)
  const recentActivity = useMemo(() => {
    const items: Array<{
      id: string;
      kind: string;
      title: string;
      meta: string;
      ts: string;
    }> = [];

    for (const r of reminders) {
      if (r.completed_at) {
        items.push({
          id: `comp-${r.id}`,
          kind: bn ? 'সম্পন্ন' : 'Completed',
          title: r.title,
          meta: `${r.category_name} · ${r.due_date}`,
          ts: r.completed_at,
        });
      } else {
        items.push({
          id: `cre-${r.id}`,
          kind: bn ? 'নির্ধারিত' : 'Scheduled',
          title: r.title,
          meta: `${r.due_date} ${r.due_time} · ${r.category_name}`,
          ts: r.updated_at || r.created_at,
        });
      }
    }

    for (const pl of prayerLogs) {
      if (pl.completed && pl.completed_at) {
        items.push({
          id: `pr-${pl.id}`,
          kind: bn ? 'নামাজ' : 'Prayer',
          title: `${formatPrayerLabel(pl.prayer_name, language)}`,
          meta: `${pl.prayer_date} · ${pl.azan_time.slice(0, 5)}`,
          ts: pl.completed_at,
        });
      }
    }

    for (const nl of notificationLogs.slice(0, 10)) {
      items.push({
        id: `nl-${nl.id}`,
        kind: nl.delivery_status,
        title: nl.title,
        meta: nl.message,
        ts: nl.created_at,
      });
    }

    return items
      .sort((a, b) => b.ts.localeCompare(a.ts))
      .slice(0, 6);
  }, [reminders, prayerLogs, notificationLogs, bn, language]);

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

  const taskStats = computeTaskStats(tasks, todayStr);
  const todaysTasks = tasks
    .filter((t) => !t.archived_at && t.status !== 'done' && (t.due_date === todayStr || isTaskOverdue(t, todayStr) || t.is_important))
    .sort((a, b) => (a.due_date || '9999').localeCompare(b.due_date || '9999'))
    .slice(0, 6);

  const handleQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setTaskBusy(true);
    setTaskErr(null);
    try {
      await onQuickAddTask({ title: taskTitle.trim(), due_date: todayStr });
      setTaskTitle('');
    } catch (err) {
      setTaskErr(err instanceof Error ? err.message : bn ? 'টাস্ক যোগ করা যায়নি।' : 'Could not add task.');
    } finally {
      setTaskBusy(false);
    }
  };

  const tasksWidget = (
    <section className="border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm" aria-labelledby="dash-tasks-title">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="dash-tasks-title" className="text-base font-bold text-gray-800 flex items-center gap-2">
          <ListTodo className="w-5 h-5 text-primary" aria-hidden="true" />
          {bn ? 'আজকের টাস্ক' : "Today's Tasks"}
        </h2>
        <button
          type="button"
          onClick={() => onNavigate('tasks')}
          className="text-xs font-semibold text-primary underline cursor-pointer"
        >
          {bn ? 'সব টাস্ক দেখুন' : 'View all tasks'}
        </button>
      </div>
      {!tasksAvailable ? (
        <p className="text-sm text-gray-800">
          {bn ? 'টাস্ক ফিচার চালু করতে ডাটাবেস মাইগ্রেশন 006 প্রয়োজন।' : 'Tasks need database migration 006.'}
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: bn ? 'মোট' : 'Total', value: taskStats.total },
              { label: bn ? 'সম্পন্ন' : 'Done', value: taskStats.done },
              { label: bn ? 'বাকি' : 'Pending', value: taskStats.pending },
              { label: bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue', value: taskStats.overdue },
            ].map((m) => (
              <div key={m.label} className="rounded-xl border border-gray-300 px-3 py-2">
                <div className="text-xs text-gray-800">{m.label}</div>
                <div className="text-xl font-bold text-gray-800">{m.value}</div>
              </div>
            ))}
          </div>
          <form onSubmit={handleQuickTask} className="flex gap-2">
            <label htmlFor="dash-quick-task" className="sr-only">{bn ? 'নতুন টাস্ক' : 'New task'}</label>
            <input
              id="dash-quick-task"
              value={taskTitle}
              onChange={(e) => setTaskTitle(e.target.value)}
              placeholder={bn ? 'দ্রুত টাস্ক যোগ করুন (আজকের জন্য)' : 'Quick add task (due today)'}
              maxLength={300}
              className="flex-1 min-w-0 rounded-xl border border-gray-300 px-3 py-2 text-sm text-gray-800 bg-white"
            />
            <button
              type="submit"
              disabled={taskBusy || !taskTitle.trim()}
              className="px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold disabled:opacity-50 cursor-pointer flex items-center gap-1 transition hover:opacity-90"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              {taskBusy ? '...' : bn ? 'যোগ' : 'Add'}
            </button>
          </form>
          {taskErr && <p role="alert" className="text-xs font-semibold text-gray-800">{taskErr}</p>}
          {todaysTasks.length === 0 ? (
            <p className="text-sm text-gray-800">{bn ? 'আজকের জন্য কোনো বাকি টাস্ক নেই।' : 'No pending tasks for today.'}</p>
          ) : (
            <ul className="space-y-2">
              {todaysTasks.map((task) => (
                <li key={task.id} className="flex items-center gap-3 rounded-xl border border-gray-300 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => void onToggleTask(task)}
                    aria-label={bn ? `${task.title} সম্পন্ন করুন` : `Complete ${task.title}`}
                    className="w-5 h-5 rounded-md border-2 border-gray-200 shrink-0 cursor-pointer hover:bg-primary"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-gray-800 truncate">{task.title}</div>
                    <div className="text-xs text-gray-800">
                      {task.due_date || (bn ? 'তারিখ নেই' : 'No date')}
                      {isTaskOverdue(task, todayStr) && (
                        <span className="ml-2 font-bold text-primary">{bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue'}</span>
                      )}
                    </div>
                  </div>
                  <span className="text-xs font-mono text-gray-800">{task.progress}%</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );

  const widgetNodes: Record<string, React.ReactNode> = {
    overview: (
      <>
<OverviewSlider
        slides={overviewSlides}
        settings={overviewSettings}
        language={language}
        canManage={canManageOverview}
        metricsSummary={{
          totalReminders,
          todayReminders: todayTotal,
          completionRatePct: overallCompletionRate,
        }}
        onNavigate={(tab) => onNavigate(tab as ActiveTab)}
      />
      </>
    ),
    today: (
      <>
<section className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="mt-hero relative overflow-hidden lg:col-span-2 rounded-3xl p-6 sm:p-8 flex flex-col justify-between gap-5 text-white shadow-lg" aria-live="polite">
          <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-20 right-24 h-40 w-40 rounded-full bg-white/5" />
          <div className="relative flex flex-wrap items-start justify-between gap-4">
            <div>
              <div className="text-sm opacity-90 mb-1">
                {tz}
              </div>
              <div
                data-testid="live-clock"
                className="text-4xl sm:text-5xl font-bold font-mono tracking-wide tabular-nums"
              >
                {formattedClock}
              </div>
              <div className="text-sm sm:text-base opacity-95 mt-2">{formattedDate}</div>
            </div>

            <div className="sm:text-right">
              <span className="text-xs font-medium opacity-90">
                {t.notificationStatus}
              </span>
              <div className="mt-1.5 inline-flex items-center sm:justify-end gap-2 rounded-full bg-white/15 px-3 py-1.5">
                <Bell className="w-4 h-4 text-blue-100" aria-hidden="true" />
                <span className="text-sm font-semibold">
                  {pushReady
                    ? t.permissionGranted
                    : pushPermission === 'denied'
                    ? t.permissionDenied
                    : t.permissionDefault}
                </span>
              </div>
            </div>
          </div>

          <div className="relative rounded-2xl bg-white/10 p-4 ring-1 ring-white/15 flex flex-wrap items-center justify-between gap-4">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-medium opacity-90">
                {t.nextReminder}
              </div>
              {nextReminder ? (
                <div className="mt-1">
                  <button
                    type="button"
                    onClick={() => onEditReminder(nextReminder)}
                    className="text-left text-lg font-bold hover:underline cursor-pointer truncate block max-w-full"
                  >
                    {nextReminder.title}
                  </button>
                  <div className="text-xs opacity-90 font-mono mt-0.5">
                    {nextReminder.due_date} · {nextReminder.due_time} ·{' '}
                    {formatPriorityLabel(nextReminder.priority, language)}
                  </div>
                </div>
              ) : (
                <div className="text-sm font-medium mt-1">
                  {t.noNextReminder}
                </div>
              )}
            </div>

            {nextReminder && (
              <button
                type="button"
                onClick={() => onCompleteReminder(nextReminder.id)}
                className="px-4 py-2 rounded-lg bg-white text-primary text-sm font-semibold cursor-pointer whitespace-nowrap shadow-sm transition hover:bg-blue-50"
              >
                {t.complete}
              </button>
            )}
          </div>
        </div>

        {/* Daily Progress Ring Card */}
        <div className="border border-gray-200 rounded-2xl bg-white p-6 flex items-center justify-between gap-4 shadow-sm">
          <div>
            <h2 className="text-base font-bold text-gray-800">
              {t.dailyProgress}
            </h2>
            <p className="text-xs text-gray-800 mt-1 font-mono tabular-nums">
              {todayCompleted} / {todayTotal}{' '}
              {bn ? 'আজকে সম্পন্ন' : 'completed today'}
            </p>
            <p className="text-xs text-primary mt-1 font-mono tabular-nums">
              {overallCompletionRate}% {bn ? 'সামগ্রিক হার' : 'overall rate'}
            </p>
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="mt-3 px-3.5 py-2 rounded-xl border border-gray-300 bg-white text-primary text-xs font-semibold cursor-pointer"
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
              stroke="#DBEAFE"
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
              fill="#1F2937"
              fontSize="16"
              fontWeight="700"
              fontFamily="Poppins, sans-serif"
            >
              {progressPct}%
            </text>
          </svg>
        </div>
      </section>
      </>
    ),
    pushBanner: !pushReady && (
        <section className="border border-gray-200 rounded-2xl bg-white p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-3">
            <BellRing className="w-6 h-6 text-primary shrink-0 mt-0.5" aria-hidden="true" />
            <div>
              <h2 className="text-base font-bold text-gray-800">
                {t.enableNotifications}
              </h2>
              <p className="text-xs text-gray-800 mt-1">
                {pushPermission === 'denied'
                  ? t.permissionDeniedHelp
                  : bn
                  ? 'ব্রাউজার বন্ধ থাকলেও নির্ধারিত সময়ে পুশ নোটিফিকেশন পেতে অনুমতি সক্রিয় করুন।'
                  : 'Enable Web Push so background reminders reach your device even when the browser is closed.'}
              </p>
              {!capabilities.vapidConfigured && (
                <p className="text-xs font-medium text-primary mt-1">
                  {bn
                    ? 'সার্ভারে VAPID Key কনফিগার বাকি রয়েছে (.env / Vercel Secrets)।'
                    : 'Server VAPID keys are not configured yet in environment variables.'}
                </p>
              )}
              {pushError && (
                <p className="text-xs font-semibold text-gray-800 mt-1">
                  {pushError}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={pushBusy}
            onClick={onEnablePush}
            className="px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-60 transition hover:opacity-90"
          >
            {pushBusy ? '...' : t.enableNotifications}
          </button>
        </section>
      ),
    metrics: (
      <>
<section
        aria-label="Key Metrics"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3"
      >
        <div className="border border-gray-200 rounded-2xl bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-800">{t.totalReminders}</div>
          <div
            data-testid="metric-total-reminders"
            className="text-2xl font-bold font-mono text-primary mt-1 tabular-nums"
          >
            {totalReminders}
          </div>
        </div>
        <div className="border border-gray-200 rounded-2xl bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-800">{t.todayReminders}</div>
          <div
            data-testid="metric-today-reminders"
            className="text-2xl font-bold font-mono text-primary mt-1 tabular-nums"
          >
            {todayTotal}
          </div>
        </div>
        <div className="border border-gray-200 rounded-2xl bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-800">{t.upcomingReminders}</div>
          <div
            data-testid="metric-upcoming-reminders"
            className="text-2xl font-bold font-mono text-primary mt-1 tabular-nums"
          >
            {upcomingReminders.length}
          </div>
        </div>
        <div className="border border-gray-200 rounded-2xl bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-800">{t.completedTasks}</div>
          <div
            data-testid="metric-completed-tasks"
            className="text-2xl font-bold font-mono text-primary mt-1 tabular-nums"
          >
            {completedReminders.length}
          </div>
        </div>
        <div className="border border-gray-200 rounded-2xl bg-white p-4 shadow-sm">
          <div className="text-xs font-medium text-gray-800">{t.pendingTasks}</div>
          <div
            data-testid="metric-pending-tasks"
            className="text-2xl font-bold font-mono text-primary mt-1 tabular-nums"
          >
            {activePending.length}
          </div>
        </div>
        <div
          className={`rounded-2xl bg-white p-4 shadow-sm ${
            overdueReminders.length > 0
              ? 'border border-red-200 bg-red-50'
              : 'border border-gray-200'
          }`}
        >
          <div className="text-xs font-medium text-gray-800">{t.overdueTasks}</div>
          <div
            data-testid="metric-overdue-tasks"
            className="text-2xl font-bold font-mono text-gray-800 mt-1 tabular-nums"
          >
            {overdueReminders.length}
          </div>
        </div>
      </section>
      </>
    ),
    productivity: (
      <>
<section className="border border-gray-200 rounded-2xl bg-white p-5 space-y-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-primary" aria-hidden="true" />
            <span>{t.productivityAnalytics}</span>
          </h2>

          <div className="flex items-center p-1 rounded-xl border border-gray-200 bg-white">
            {(['daily', 'weekly', 'monthly'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setStatsPeriod(p)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  statsPeriod === p
                    ? 'bg-primary text-white'
                    : 'bg-white text-gray-800'
                }`}
              >
                {p === 'daily'
                  ? t.dailyView
                  : p === 'weekly'
                  ? t.weeklyView
                  : t.monthlyView}
              </button>
            ))}
          </div>
        </div>

        {/* Summary Rates */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="border border-gray-300 rounded-xl p-3.5">
            <div className="text-xs text-gray-800">
              {bn ? 'কাজ সম্পন্নের হার' : 'Task Completion Rate'}
            </div>
            <div className="text-xl font-bold font-mono text-primary mt-1 tabular-nums">
              {periodStats.completionRate}%
            </div>
            <div className="text-[11px] font-mono text-gray-800 mt-0.5 tabular-nums">
              {periodStats.completed} / {periodStats.total} {bn ? 'টি' : 'tasks'}
            </div>
          </div>

          <div className="border border-gray-300 rounded-xl p-3.5">
            <div className="text-xs text-gray-800">
              {bn ? 'নামাজের ধারাবাহিকতা' : 'Prayer Consistency'}
            </div>
            <div className="text-xl font-bold font-mono text-primary mt-1 tabular-nums">
              {periodStats.prayerRate}%
            </div>
            <div className="text-[11px] font-mono text-gray-800 mt-0.5 tabular-nums">
              {periodStats.prayersDone} {bn ? 'ওয়াক্ত আদায়' : 'prayers logged'}
            </div>
          </div>

          <div className="border border-gray-300 rounded-xl p-3.5">
            <div className="text-xs text-gray-800">
              {bn ? 'অভ্যাস ও রুটিন' : 'Habit Adherence'}
            </div>
            <div className="text-xl font-bold font-mono text-primary mt-1 tabular-nums">
              {periodStats.habitRate}%
            </div>
            <div className="text-[11px] font-mono text-gray-800 mt-0.5 tabular-nums">
              {periodStats.periodHabitLogs} {bn ? 'টি চেক-ইন' : 'check-ins'}
            </div>
          </div>

          <div className="border border-gray-300 rounded-xl p-3.5">
            <div className="text-xs text-gray-800">
              {bn ? 'বাকি / চলমান কাজ' : 'Active in Period'}
            </div>
            <div className="text-xl font-bold font-mono text-primary mt-1 tabular-nums">
              {periodStats.pending}
            </div>
            <div className="text-[11px] font-mono text-gray-800 mt-0.5 tabular-nums">
              {overdueReminders.length} {bn ? 'টি মেয়াদোত্তীর্ণ' : 'overdue total'}
            </div>
          </div>
        </div>

        {/* 7-Day Activity Bar Chart + Category Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 pt-2 border-t border-gray-200">
          <div className="lg:col-span-7 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-bold text-gray-800">
                {bn ? 'গত ৭ দিনের কাজের পরিসংখ্যান' : 'Last 7 Days Activity'}
              </span>
              <span className="font-mono text-primary">
                {bn ? 'মোট বনাম সম্পন্ন' : 'Total vs Completed'}
              </span>
            </div>

            <div className="grid grid-cols-7 gap-2 items-end h-32 pt-4">
              {sevenDaySeries.map((day) => {
                const totalHeight = Math.round((day.total / maxChartValue) * 100);
                const doneHeight = Math.round((day.completed / maxChartValue) * 100);
                return (
                  <div
                    key={day.date}
                    className="flex flex-col items-center justify-end h-full gap-1"
                  >
                    <div className="text-[10px] font-mono text-gray-800 tabular-nums">
                      {day.completed}/{day.total}
                    </div>
                    <div className="w-full max-w-[32px] h-20 flex items-end justify-center gap-0.5 border-b border-gray-100">
                      <div
                        style={{ height: `${Math.max(4, totalHeight)}%` }}
                        className="w-2.5 bg-primary/30 rounded-t"
                        title={`Total: ${day.total}`}
                      />
                      <div
                        style={{ height: `${day.completed > 0 ? Math.max(8, doneHeight) : 0}%` }}
                        className="w-2.5 bg-primary rounded-t"
                        title={`Completed: ${day.completed}`}
                      />
                    </div>
                    <div className="text-[11px] font-mono text-gray-800 tabular-nums">
                      {day.label}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-5 space-y-2.5">
            <div className="text-xs font-bold text-gray-800">
              {bn ? 'ক্যাটাগরি অনুযায়ী অগ্রগতি' : 'Category Breakdown'}
            </div>
            {categoryStats.length === 0 ? (
              <p className="text-xs text-gray-800">
                {bn ? 'কোনো ডেটা নেই।' : 'No reminder categories yet.'}
              </p>
            ) : (
              <div className="space-y-2.5">
                {categoryStats.map((cat) => {
                  const pct =
                    cat.total > 0 ? Math.round((cat.completed / cat.total) * 100) : 0;
                  return (
                    <div key={cat.name} className="space-y-1">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-semibold text-gray-800 truncate">
                          {cat.name}
                        </span>
                        <span className="font-mono text-gray-800 tabular-nums">
                          {cat.completed}/{cat.total} ({pct}%)
                        </span>
                      </div>
                      <div className="w-full h-2 rounded-full bg-primary/20 overflow-hidden">
                        <div
                          style={{ width: `${pct}%` }}
                          className="h-full bg-primary rounded-full"
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </section>
      </>
    ),
    quickAdd: (
      <>
<section className="border border-gray-200 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-base font-bold text-gray-800 mb-3">
          {t.quickAdd}
        </h2>
        {quickErr && (
          <div role="alert" className="mb-3 text-xs font-semibold text-gray-800">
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
            placeholder={bn ? 'রিমাইন্ডার লিখুন...' : 'Enter reminder title...'}
            value={quickTitle}
            onChange={(e) => setQuickTitle(e.target.value)}
            className="sm:col-span-2 px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              required
              aria-label={t.date}
              value={quickDate}
              onChange={(e) => setQuickDate(e.target.value)}
              className="px-2.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-mono"
            />
            <input
              type="time"
              required
              aria-label={t.time}
              value={quickTime}
              onChange={(e) => setQuickTime(e.target.value)}
              className="px-2.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={adding}
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-60 transition hover:opacity-90"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{adding ? '...' : t.save}</span>
          </button>
        </form>
      </section>
      </>
    ),
    important: (
      <>
<section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{t.importantReminders}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="text-xs font-semibold text-primary cursor-pointer"
            >
              {t.all}
            </button>
          </div>

          {importantReminders.length === 0 ? (
            <p className="text-sm text-gray-800 py-4 text-center">
              {bn
                ? 'কোনো জরুরি বা মেয়াদোত্তীর্ণ রিমাইন্ডার নেই।'
                : 'No overdue or high-priority reminders right now.'}
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {importantReminders.map((rem) => {
                const isOverdue = rem.due_at_utc < nowIso;
                return (
                  <li
                    key={rem.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <button
                      type="button"
                      onClick={() => onEditReminder(rem)}
                      className="text-left min-w-0 flex-1 cursor-pointer"
                    >
                      <div className="text-sm font-semibold text-gray-800 truncate">
                        {rem.title}
                      </div>
                      <div className="text-xs text-gray-800 font-mono mt-0.5">
                        {rem.due_date} · {rem.due_time} ·{' '}
                        <span className="font-bold text-primary">
                          {isOverdue
                            ? bn
                              ? 'মেয়াদোত্তীর্ণ'
                              : 'Overdue'
                            : formatPriorityLabel(rem.priority, language)}
                        </span>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onCompleteReminder(rem.id)}
                      className="px-3 py-1.5 rounded-lg bg-primary text-white text-xs font-semibold cursor-pointer shrink-0 transition hover:opacity-90"
                    >
                      {t.complete}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{t.recentActivity}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-semibold text-primary cursor-pointer"
            >
              {t.navNotifications}
            </button>
          </div>

          {recentActivity.length === 0 ? (
            <p className="text-sm text-gray-800 py-4 text-center">
              {bn ? 'কোনো সাম্প্রতিক কার্যক্রম নেই।' : 'No recent activity recorded yet.'}
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {recentActivity.map((act) => (
                <li key={act.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-gray-800 truncate">
                      {act.title}
                    </div>
                    <div className="text-xs text-gray-800 truncate">{act.meta}</div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-primary shrink-0">
                    {act.kind}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      </>
    ),
    upcoming: (
      <>
<section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <Clock className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{t.upcomingReminders}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('reminders')}
              className="text-xs font-semibold text-primary cursor-pointer"
            >
              {t.all}
            </button>
          </div>

          {upcomingReminders.length === 0 ? (
            <p className="text-sm text-gray-800 py-6 text-center">
              {t.noNextReminder}
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {upcomingReminders.slice(0, 5).map((rem) => (
                <li
                  key={rem.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onEditReminder(rem)}
                    className="text-left min-w-0 flex-1 cursor-pointer"
                  >
                    <div className="text-sm font-semibold text-gray-800 truncate">
                      {rem.title}
                    </div>
                    <div className="text-xs text-gray-800 font-mono mt-0.5">
                      {rem.due_date} · {rem.due_time} · {rem.category_name}
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCompleteReminder(rem.id)}
                    aria-label={`${t.complete} ${rem.title}`}
                    className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-primary text-xs font-semibold cursor-pointer shrink-0"
                  >
                    {t.complete}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Today's Prayer Times */}
        <div className="border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <Moon className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{t.todayPrayers}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('prayer')}
              className="text-xs font-semibold text-primary cursor-pointer"
            >
              {t.edit}
            </button>
          </div>

          <div className="divide-y divide-gray-100">
            {todayPrayerRows.map((p) => (
              <div
                key={p.name}
                className="py-2.5 flex items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5">
                  <CheckCircle2
                    className={`w-4 h-4 ${
                      p.completed ? 'text-primary' : 'text-primary opacity-30'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="text-sm font-semibold text-gray-800">
                    {formatPrayerLabel(p.name, language)}
                  </span>
                </div>
                <div className="text-xs font-mono text-gray-800 tabular-nums">
                  {t.azanTime}: {p.azan} · {t.jamaatTime}: {p.jamaat}
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
      </>
    ),
    tasks: tasksWidget,
    calendar: (
      <>
<section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-gray-200 rounded-2xl bg-white p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <Calendar className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{t.calendarOverview}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('calendar')}
              className="text-xs font-semibold text-primary cursor-pointer"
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
                  className={`p-2 rounded-xl border border-gray-200 cursor-pointer ${
                    isToday
                      ? 'bg-primary text-white'
                      : 'bg-white text-gray-800'
                  }`}
                >
                  <div className="font-mono font-bold tabular-nums">{dayNum}</div>
                  <div className="text-[10px] font-mono mt-1 tabular-nums">{count}</div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="border border-gray-200 rounded-2xl bg-white p-5 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <Bell className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>{t.recentNotifications}</span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-semibold text-primary cursor-pointer"
            >
              {t.all}
            </button>
          </div>

          {notificationLogs.length === 0 ? (
            <p className="text-sm text-gray-800 py-4 text-center">
              {bn
                ? 'এখনো কোনো নোটিফিকেশন লগ নেই।'
                : 'No notification logs recorded yet.'}
            </p>
          ) : (
            <ul className="divide-y divide-gray-100">
              {notificationLogs.slice(0, 4).map((log) => (
                <li key={log.id} className="py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-gray-800 truncate">
                      {log.title}
                    </div>
                    <div className="text-xs text-gray-800 truncate">
                      {log.message}
                    </div>
                  </div>
                  <span className="text-xs font-mono font-semibold text-primary shrink-0">
                    {log.delivery_status}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      </>
    ),
  };

  const widgetConfig = overviewSettings.dashboard_widgets || {};
  const isWidgetVisible = (id: string) => {
    if (id === 'overview' && overviewSettings.show_overview === false) return false;
    return widgetConfig[id] !== false;
  };
  const orderedWidgetIds = resolveWidgetOrder(overviewSettings.widget_order);
  const announcementVisible = Boolean(
    overviewSettings.announcement_enabled && overviewSettings.announcement_text?.trim()
  );

  return (
    <div className="space-y-6">
      {announcementVisible && (
        <section
          role="status"
          className="mt-hero text-white rounded-2xl px-5 py-4 flex items-start gap-3 shadow-sm"
        >
          <Megaphone className="w-5 h-5 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-sm font-semibold leading-relaxed">{overviewSettings.announcement_text}</p>
        </section>
      )}
      {orderedWidgetIds.map((id) =>
        id === 'pushBanner' ? (
          <React.Fragment key={id}>{widgetNodes.pushBanner}</React.Fragment>
        ) : isWidgetVisible(id) ? (
          <React.Fragment key={id}>{widgetNodes[id]}</React.Fragment>
        ) : null
      )}
    </div>
  );
};

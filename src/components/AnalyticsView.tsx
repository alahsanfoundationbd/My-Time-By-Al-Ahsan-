import React, { useMemo, useState } from 'react';
import { Activity, BarChart3, CheckCircle2, Clock, ListTodo } from 'lucide-react';
import type { LanguageCode, NotificationLog, Reminder, Task } from '../types/mytime';
import { getTodayDateInTimezone } from '../utils/timezone';
import {
  buildActivityFeed,
  buildDailySeries,
  computeTaskStats,
  summarizeSeries,
} from '../utils/productivity';

interface AnalyticsViewProps {
  reminders: Reminder[];
  tasks: Task[];
  notificationLogs: NotificationLog[];
  timezone: string;
  language: LanguageCode;
}

type Period = 7 | 30 | 90;

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  reminders,
  tasks,
  notificationLogs,
  timezone,
  language,
}) => {
  const bn = language === 'bn';
  const [period, setPeriod] = useState<Period>(7);
  const today = getTodayDateInTimezone(timezone);

  const series = useMemo(
    () => buildDailySeries(reminders, tasks, timezone, period),
    [reminders, tasks, timezone, period]
  );
  const summary = summarizeSeries(series);
  const prevSeries = useMemo(
    () => buildDailySeries(reminders, tasks, timezone, period * 2).slice(0, period),
    [reminders, tasks, timezone, period]
  );
  const prev = summarizeSeries(prevSeries);
  const taskStats = computeTaskStats(tasks, today);

  const nowIso = new Date().toISOString();
  const overdueReminders = reminders.filter(
    (r) => (r.status === 'pending' || r.status === 'snoozed') && r.due_at_utc < nowIso
  ).length;
  const completedReminders = reminders.filter((r) => r.status === 'completed').length;
  const reminderRate = reminders.length === 0 ? 0 : Math.round((completedReminders / reminders.length) * 100);

  const feed = buildActivityFeed(reminders, tasks, notificationLogs, 15);

  // Aggregate long periods into weeks so bars stay readable
  const bars = useMemo(() => {
    if (period === 7) return series.map((d) => ({ key: d.date, label: d.date.slice(5), r: d.remindersCompleted, t: d.tasksCompleted }));
    const size = period === 30 ? 5 : 10;
    const out: Array<{ key: string; label: string; r: number; t: number }> = [];
    for (let i = 0; i < series.length; i += size) {
      const chunk = series.slice(i, i + size);
      out.push({
        key: chunk[0].date,
        label: `${chunk[0].date.slice(5)}`,
        r: chunk.reduce((a, b) => a + b.remindersCompleted, 0),
        t: chunk.reduce((a, b) => a + b.tasksCompleted, 0),
      });
    }
    return out;
  }, [series, period]);
  const maxAgg = Math.max(1, ...bars.map((b) => b.r + b.t));

  const trend = (cur: number, before: number) => {
    if (before === 0 && cur === 0) return bn ? 'পরিবর্তন নেই' : 'No change';
    if (before === 0) return bn ? 'নতুন কার্যক্রম' : 'New activity';
    const pct = Math.round(((cur - before) / before) * 100);
    return `${pct >= 0 ? '▲' : '▼'} ${Math.abs(pct)}% ${bn ? 'আগের সময়ের তুলনায়' : 'vs previous period'}`;
  };

  const fmt = (iso: string) =>
    new Intl.DateTimeFormat(bn ? 'bn-BD' : 'en-US', {
      timeZone: timezone,
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(iso));

  const kindLabel: Record<string, string> = bn
    ? { reminder_completed: 'রিমাইন্ডার সম্পন্ন', task_completed: 'টাস্ক সম্পন্ন', task_created: 'টাস্ক তৈরি', notification: 'নোটিফিকেশন' }
    : { reminder_completed: 'Reminder completed', task_completed: 'Task completed', task_created: 'Task created', notification: 'Notification' };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-bold text-[#000000] flex items-center gap-2">
          <BarChart3 className="w-6 h-6 text-[#4A90E2]" aria-hidden="true" />
          {bn ? 'প্রোডাক্টিভিটি রিপোর্ট' : 'Productivity Reports'}
        </h1>
        <div className="flex gap-2" role="tablist">
          {([7, 30, 90] as Period[]).map((p) => (
            <button
              key={p}
              type="button"
              role="tab"
              aria-selected={period === p}
              onClick={() => setPeriod(p)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border border-[#4A90E2] cursor-pointer ${
                period === p ? 'bg-[#4A90E2] text-[#FFFFFF]' : 'bg-[#FFFFFF] text-[#000000]'
              }`}
            >
              {p === 7 ? (bn ? 'সাপ্তাহিক' : 'Weekly') : p === 30 ? (bn ? 'মাসিক' : 'Monthly') : bn ? '৩ মাস' : '3 months'}
            </button>
          ))}
        </div>
      </header>

      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { icon: CheckCircle2, l: bn ? 'সম্পন্ন রিমাইন্ডার' : 'Reminders completed', v: summary.completedReminders, s: trend(summary.completedReminders, prev.completedReminders) },
          { icon: ListTodo, l: bn ? 'সম্পন্ন টাস্ক' : 'Tasks completed', v: summary.completedTasks, s: trend(summary.completedTasks, prev.completedTasks) },
          { icon: Activity, l: bn ? 'রিমাইন্ডার সম্পন্নের হার' : 'Reminder completion rate', v: `${summary.reminderCompletionRate}%`, s: bn ? `${summary.dueReminders}টি নির্ধারিত` : `${summary.dueReminders} scheduled` },
          { icon: Clock, l: bn ? 'মেয়াদোত্তীর্ণ (এখন)' : 'Overdue (now)', v: overdueReminders + taskStats.overdue, s: bn ? `রিমাইন্ডার ${overdueReminders} · টাস্ক ${taskStats.overdue}` : `Reminders ${overdueReminders} · Tasks ${taskStats.overdue}` },
        ].map((m) => {
          const Icon = m.icon;
          return (
            <div key={m.l} className="rounded-2xl border border-[#4A90E2] p-4 bg-[#FFFFFF] space-y-1">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#000000]">
                <Icon className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
                {m.l}
              </div>
              <div className="text-2xl font-bold text-[#000000]">{m.v}</div>
              <div className="text-[11px] text-[#000000]">{m.s}</div>
            </div>
          );
        })}
      </section>

      <section className="border border-[#4A90E2] rounded-2xl p-5 bg-[#FFFFFF] space-y-4">
        <h2 className="text-base font-bold text-[#000000]">{bn ? 'সম্পন্ন কাজের প্রবণতা' : 'Completion trend'}</h2>
        {summary.completedReminders + summary.completedTasks === 0 ? (
          <p className="text-sm text-[#000000]">{bn ? 'এই সময়ে এখনো কোনো কাজ সম্পন্ন হয়নি।' : 'Nothing completed in this period yet.'}</p>
        ) : (
          <div className="flex items-end gap-1.5 h-48" role="img" aria-label={bn ? 'সম্পন্ন কাজের বার চার্ট' : 'Bar chart of completed items'}>
            {bars.map((b) => (
              <div key={b.key} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                <div className="w-full flex flex-col justify-end h-40">
                  <div className="w-full bg-[#4A90E2] rounded-t" style={{ height: `${(b.t / maxAgg) * 100}%` }} title={`${bn ? 'টাস্ক' : 'Tasks'}: ${b.t}`} />
                  <div className="w-full bg-[#000000]" style={{ height: `${(b.r / maxAgg) * 100}%` }} title={`${bn ? 'রিমাইন্ডার' : 'Reminders'}: ${b.r}`} />
                </div>
                <span className="text-[9px] text-[#000000] truncate w-full text-center">{b.label}</span>
              </div>
            ))}
          </div>
        )}
        <div className="flex gap-4 text-xs text-[#000000]">
          <span className="flex items-center gap-1"><span className="w-3 h-3 bg-[#4A90E2] inline-block rounded-sm" />{bn ? 'টাস্ক' : 'Tasks'}</span>
          <span className="flex items-center gap-1"><span className="w-3 h-3 bg-[#000000] inline-block rounded-sm" />{bn ? 'রিমাইন্ডার' : 'Reminders'}</span>
        </div>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-[#4A90E2] rounded-2xl p-5 bg-[#FFFFFF] space-y-3">
          <h2 className="text-base font-bold text-[#000000]">{bn ? 'সম্পন্ন বনাম বাকি' : 'Completed vs pending'}</h2>
          {[
            { l: bn ? 'রিমাইন্ডার' : 'Reminders', done: completedReminders, total: reminders.length, rate: reminderRate },
            { l: bn ? 'টাস্ক' : 'Tasks', done: taskStats.done, total: taskStats.total, rate: taskStats.completionRate },
          ].map((row) => (
            <div key={row.l} className="space-y-1">
              <div className="flex justify-between text-sm text-[#000000]">
                <span className="font-semibold">{row.l}</span>
                <span>{row.done}/{row.total} ({row.rate}%)</span>
              </div>
              <div className="h-3 rounded-full border border-[#4A90E2] overflow-hidden">
                <div className="h-full bg-[#4A90E2]" style={{ width: `${row.rate}%` }} />
              </div>
            </div>
          ))}
          <p className="text-xs text-[#000000]">
            {bn ? `গড় টাস্ক অগ্রগতি: ${taskStats.avgProgress}%` : `Average task progress: ${taskStats.avgProgress}%`}
          </p>
        </div>

        <div className="border border-[#4A90E2] rounded-2xl p-5 bg-[#FFFFFF] space-y-3">
          <h2 className="text-base font-bold text-[#000000]">{bn ? 'কার্যক্রমের ইতিহাস' : 'Activity history'}</h2>
          {feed.length === 0 ? (
            <p className="text-sm text-[#000000]">{bn ? 'এখনো কোনো কার্যক্রম নেই।' : 'No activity yet.'}</p>
          ) : (
            <ul className="space-y-2 max-h-80 overflow-y-auto">
              {feed.map((item) => (
                <li key={item.id} className="flex items-start justify-between gap-3 text-sm border-b border-[#4A90E2]/30 pb-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#000000] truncate">{item.title}</div>
                    <div className="text-xs text-[#4A90E2]">{kindLabel[item.kind]}{item.detail ? ` · ${item.detail}` : ''}</div>
                  </div>
                  <time className="text-[11px] text-[#000000] shrink-0" dateTime={item.at}>{fmt(item.at)}</time>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
};

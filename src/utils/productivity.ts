import type { NotificationLog, Reminder, Task } from '../types/mytime';
import { addDaysToDateString, getTodayDateInTimezone } from './timezone';

export const DASHBOARD_WIDGETS: Array<{ id: string; labelBn: string; labelEn: string }> = [
  { id: 'overview', labelBn: 'ওভারভিউ স্লাইডার', labelEn: 'Overview slider' },
  { id: 'today', labelBn: 'আজকের সারাংশ ও ঘড়ি', labelEn: "Today's summary & clock" },
  { id: 'pushBanner', labelBn: 'নোটিফিকেশন চালুর ব্যানার', labelEn: 'Enable-notifications banner' },
  { id: 'metrics', labelBn: 'রিমাইন্ডার পরিসংখ্যান', labelEn: 'Reminder counters' },
  { id: 'tasks', labelBn: 'আজকের টাস্ক', labelEn: "Today's tasks" },
  { id: 'productivity', labelBn: 'প্রোডাক্টিভিটি চার্ট', labelEn: 'Productivity charts' },
  { id: 'quickAdd', labelBn: 'দ্রুত রিমাইন্ডার যোগ', labelEn: 'Quick add reminder' },
  { id: 'important', labelBn: 'গুরুত্বপূর্ণ ও সাম্প্রতিক কার্যক্রম', labelEn: 'Important & recent activity' },
  { id: 'upcoming', labelBn: 'আসন্ন রিমাইন্ডার ও নামাজ', labelEn: 'Upcoming & prayer times' },
  { id: 'calendar', labelBn: 'ক্যালেন্ডার ও নোটিফিকেশন ইতিহাস', labelEn: 'Calendar & notification history' },
];

export const DEFAULT_WIDGET_ORDER = DASHBOARD_WIDGETS.map((w) => w.id);

/** Saved order first (only known ids, no duplicates), then any new widgets. */
export function resolveWidgetOrder(saved: string[] | null | undefined): string[] {
  const known = new Set(DEFAULT_WIDGET_ORDER);
  const out: string[] = [];
  for (const id of saved || []) {
    if (known.has(id) && !out.includes(id)) out.push(id);
  }
  for (const id of DEFAULT_WIDGET_ORDER) if (!out.includes(id)) out.push(id);
  return out;
}

/** YYYY-MM-DD of an ISO instant in the given timezone. */
export function isoToLocalDate(iso: string, tz: string): string {
  return getTodayDateInTimezone(tz, new Date(iso));
}

export function isTaskOverdue(task: Task, today: string): boolean {
  return task.status !== 'done' && !!task.due_date && task.due_date < today;
}

export interface TaskStats {
  total: number;
  done: number;
  pending: number;
  inProgress: number;
  overdue: number;
  dueToday: number;
  completionRate: number;
  avgProgress: number;
}

export function computeTaskStats(tasks: Task[], today: string): TaskStats {
  const live = tasks.filter((t) => !t.archived_at);
  const done = live.filter((t) => t.status === 'done').length;
  const total = live.length;
  return {
    total,
    done,
    pending: total - done,
    inProgress: live.filter((t) => t.status === 'in_progress').length,
    overdue: live.filter((t) => isTaskOverdue(t, today)).length,
    dueToday: live.filter((t) => t.due_date === today && t.status !== 'done').length,
    completionRate: total === 0 ? 0 : Math.round((done / total) * 100),
    avgProgress: total === 0 ? 0 : Math.round(live.reduce((a, t) => a + t.progress, 0) / total),
  };
}

export interface DayBucket {
  date: string;
  remindersDue: number;
  remindersCompleted: number;
  tasksCompleted: number;
  tasksCreated: number;
}

/** Real per-day activity for the last `days` days (inclusive of today). */
export function buildDailySeries(
  reminders: Reminder[],
  tasks: Task[],
  tz: string,
  days: number,
  now: Date = new Date()
): DayBucket[] {
  const today = getTodayDateInTimezone(tz, now);
  const buckets = new Map<string, DayBucket>();
  const order: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = addDaysToDateString(today, -i);
    order.push(d);
    buckets.set(d, { date: d, remindersDue: 0, remindersCompleted: 0, tasksCompleted: 0, tasksCreated: 0 });
  }
  for (const r of reminders) {
    const due = buckets.get(r.due_date);
    if (due) due.remindersDue += 1;
    if (r.completed_at) {
      const b = buckets.get(isoToLocalDate(r.completed_at, tz));
      if (b) b.remindersCompleted += 1;
    }
  }
  for (const t of tasks) {
    const c = buckets.get(isoToLocalDate(t.created_at, tz));
    if (c) c.tasksCreated += 1;
    if (t.completed_at) {
      const b = buckets.get(isoToLocalDate(t.completed_at, tz));
      if (b) b.tasksCompleted += 1;
    }
  }
  return order.map((d) => buckets.get(d)!);
}

export interface PeriodSummary {
  completedReminders: number;
  dueReminders: number;
  reminderCompletionRate: number;
  completedTasks: number;
  createdTasks: number;
}

export function summarizeSeries(series: DayBucket[]): PeriodSummary {
  const dueReminders = series.reduce((a, b) => a + b.remindersDue, 0);
  const completedReminders = series.reduce((a, b) => a + b.remindersCompleted, 0);
  return {
    dueReminders,
    completedReminders,
    reminderCompletionRate: dueReminders === 0 ? 0 : Math.min(100, Math.round((completedReminders / dueReminders) * 100)),
    completedTasks: series.reduce((a, b) => a + b.tasksCompleted, 0),
    createdTasks: series.reduce((a, b) => a + b.tasksCreated, 0),
  };
}

export interface ActivityItem {
  id: string;
  at: string;
  kind: 'reminder_completed' | 'task_completed' | 'task_created' | 'notification';
  title: string;
  detail?: string;
}

export function buildActivityFeed(
  reminders: Reminder[],
  tasks: Task[],
  logs: NotificationLog[],
  limit = 20
): ActivityItem[] {
  const items: ActivityItem[] = [];
  for (const r of reminders) {
    if (r.completed_at) items.push({ id: `r-${r.id}`, at: r.completed_at, kind: 'reminder_completed', title: r.title });
  }
  for (const t of tasks) {
    items.push({ id: `tc-${t.id}`, at: t.created_at, kind: 'task_created', title: t.title });
    if (t.completed_at) items.push({ id: `td-${t.id}`, at: t.completed_at, kind: 'task_completed', title: t.title });
  }
  for (const l of logs) {
    items.push({ id: `n-${l.id}`, at: l.created_at, kind: 'notification', title: l.title, detail: l.delivery_status });
  }
  return items.sort((a, b) => b.at.localeCompare(a.at)).slice(0, limit);
}

/** Human label for delivery state, never claiming device display without a receipt. */
export function deliveryStateLabel(log: Pick<NotificationLog, 'delivery_status' | 'displayed_at' | 'clicked_at'>, bn: boolean): string {
  if (log.delivery_status === 'Sent') {
    if (log.clicked_at) return bn ? 'ডিভাইসে দেখানো ও ক্লিক হয়েছে' : 'Displayed & clicked';
    if (log.displayed_at) return bn ? 'ডিভাইসে দেখানো হয়েছে' : 'Displayed on device';
    return bn ? 'Push সার্ভিসে পৌঁছেছে' : 'Sent to push service';
  }
  const map: Record<string, [string, string]> = {
    Pending: ['অপেক্ষমাণ', 'Pending'],
    Processing: ['প্রসেস হচ্ছে', 'Processing'],
    Failed: ['ব্যর্থ', 'Failed'],
    Expired: ['মেয়াদোত্তীর্ণ', 'Expired'],
    Cancelled: ['বাতিল', 'Cancelled'],
  };
  const pair = map[log.delivery_status];
  return pair ? (bn ? pair[0] : pair[1]) : log.delivery_status;
}

import test from 'node:test';
import assert from 'node:assert/strict';
import type { NotificationLog, Reminder, Task } from '../types/mytime';
import {
  DEFAULT_WIDGET_ORDER,
  buildDailySeries,
  computeTaskStats,
  deliveryStateLabel,
  resolveWidgetOrder,
  summarizeSeries,
} from './productivity';
import { normalizeTaskUpdate } from '../server/extendedRoutes';

const task = (over: Partial<Task>): Task => ({
  id: over.id || 't1',
  owner_id: 'o',
  title: 'T',
  description: '',
  category_name: 'General',
  priority: 'medium',
  status: 'todo',
  progress: 0,
  due_date: null,
  is_important: false,
  completed_at: null,
  archived_at: null,
  created_at: '2026-12-01T04:00:00.000Z',
  updated_at: '2026-12-01T04:00:00.000Z',
  ...over,
});

test('resolveWidgetOrder keeps saved order, drops unknown/duplicate ids and appends new widgets', () => {
  const out = resolveWidgetOrder(['tasks', 'bogus', 'tasks', 'today']);
  assert.equal(out[0], 'tasks');
  assert.equal(out[1], 'today');
  assert.equal(out.length, DEFAULT_WIDGET_ORDER.length);
  assert.ok(!out.includes('bogus'));
  assert.deepEqual(resolveWidgetOrder(null), DEFAULT_WIDGET_ORDER);
});

test('computeTaskStats counts overdue/due-today and ignores archived tasks', () => {
  const s = computeTaskStats(
    [
      task({ id: 'a', status: 'done', progress: 100, completed_at: '2026-12-02T00:00:00Z' }),
      task({ id: 'b', due_date: '2026-12-01' }),
      task({ id: 'c', due_date: '2026-12-05', status: 'in_progress', progress: 50 }),
      task({ id: 'd', archived_at: '2026-12-03T00:00:00Z' }),
    ],
    '2026-12-05'
  );
  assert.equal(s.total, 3);
  assert.equal(s.done, 1);
  assert.equal(s.overdue, 1);
  assert.equal(s.dueToday, 1);
  assert.equal(s.inProgress, 1);
  assert.equal(s.completionRate, 33);
  assert.equal(s.avgProgress, 50);
});

test('buildDailySeries buckets completions by Asia/Dhaka local date', () => {
  // 2026-12-04T19:30Z is 01:30 on 2026-12-05 in Dhaka (UTC+6)
  const reminders = [
    { id: 'r', due_date: '2026-12-05', completed_at: '2026-12-04T19:30:00.000Z' } as unknown as Reminder,
  ];
  const tasks = [task({ status: 'done', completed_at: '2026-12-04T17:00:00.000Z', created_at: '2026-12-04T10:00:00.000Z' })];
  const series = buildDailySeries(reminders, tasks, 'Asia/Dhaka', 7, new Date('2026-12-05T06:00:00Z'));
  assert.equal(series.length, 7);
  const last = series[6];
  const prev = series[5];
  assert.equal(last.date, '2026-12-05');
  assert.equal(last.remindersCompleted, 1);
  assert.equal(last.remindersDue, 1);
  assert.equal(prev.tasksCompleted, 1);
  const sum = summarizeSeries(series);
  assert.equal(sum.completedReminders, 1);
  assert.equal(sum.reminderCompletionRate, 100);
});

test('deliveryStateLabel never claims device display without a receipt', () => {
  const base = { delivery_status: 'Sent', displayed_at: null, clicked_at: null } as Pick<
    NotificationLog,
    'delivery_status' | 'displayed_at' | 'clicked_at'
  >;
  assert.equal(deliveryStateLabel(base, false), 'Sent to push service');
  assert.equal(deliveryStateLabel({ ...base, displayed_at: '2026-12-05T00:00:00Z' }, false), 'Displayed on device');
  assert.equal(deliveryStateLabel({ ...base, delivery_status: 'Failed' }, true), 'ব্যর্থ');
});

test('normalizeTaskUpdate keeps status, progress and completed_at consistent', () => {
  const now = '2026-12-05T06:00:00.000Z';
  assert.deepEqual(normalizeTaskUpdate(null, { status: 'done' }, now), { status: 'done', progress: 100, completed_at: now });
  assert.deepEqual(normalizeTaskUpdate(null, {}, now), { status: 'todo', progress: 0, completed_at: null });
  const done = { status: 'done' as const, progress: 100, completed_at: '2026-12-01T00:00:00Z' };
  // re-saving a done task keeps the original completion time
  assert.equal(normalizeTaskUpdate(done, { status: 'done' }, now).completed_at, '2026-12-01T00:00:00Z');
  // reopening clears completion
  assert.deepEqual(normalizeTaskUpdate(done, { status: 'todo' }, now), { status: 'todo', progress: 0, completed_at: null });
  // lowering progress on a done task reopens it as in progress
  assert.deepEqual(normalizeTaskUpdate(done, { progress: 40 }, now), { status: 'in_progress', progress: 40, completed_at: null });
  // progress 100 completes
  assert.equal(normalizeTaskUpdate({ status: 'in_progress', progress: 60, completed_at: null }, { progress: 100 }, now).status, 'done');
  // starting a task gives visible progress
  assert.equal(normalizeTaskUpdate({ status: 'todo', progress: 0, completed_at: null }, { status: 'in_progress' }, now).progress, 10);
});

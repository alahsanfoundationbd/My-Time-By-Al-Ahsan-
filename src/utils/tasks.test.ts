import assert from 'node:assert/strict';
import test from 'node:test';
import type { Task } from '../types/mytime.js';
import {
  computeTaskStats,
  filterTasks,
  isTaskOverdue,
  taskDueTimestamp,
} from './tasks.js';

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: 't1',
    owner_id: 'o1',
    title: 'Task',
    description: '',
    category_name: 'General',
    priority: 'medium',
    due_date: '2026-12-04',
    due_time: '10:00',
    completed: false,
    completed_at: null,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

test('taskDueTimestamp handles missing date and time', () => {
  assert.equal(taskDueTimestamp(makeTask({ due_date: null })), null);
  assert.equal(
    taskDueTimestamp(makeTask({ due_date: '2026-12-04', due_time: null })),
    Date.parse('2026-12-04T23:59:00Z')
  );
});

test('isTaskOverdue compares local day and time, and ignores completed tasks', () => {
  const now = new Date(2026, 11, 4, 12, 0, 0);
  assert.equal(
    isTaskOverdue(makeTask({ due_date: '2026-12-04', due_time: '10:00' }), now),
    true
  );
  assert.equal(
    isTaskOverdue(makeTask({ due_date: '2026-12-04', due_time: '13:00' }), now),
    false
  );
  assert.equal(
    isTaskOverdue(makeTask({ due_date: '2026-12-03', due_time: '13:00' }), now),
    true
  );
  assert.equal(
    isTaskOverdue(
      makeTask({ due_date: '2026-12-03', completed: true, completed_at: 'x' }),
      now
    ),
    false
  );
  assert.equal(isTaskOverdue(makeTask({ due_date: '2026-12-04', due_time: null }), now), false);
});

test('computeTaskStats aggregates real task fields', () => {
  const now = new Date(2026, 11, 4, 12, 0, 0);
  const tasks = [
    makeTask({ id: 'a', due_date: '2026-12-04', due_time: '10:00' }),
    makeTask({ id: 'b', due_date: '2026-12-04', due_time: '18:00' }),
    makeTask({
      id: 'c',
      due_date: '2026-12-04',
      due_time: '09:00',
      completed: true,
      completed_at: '2026-12-04T03:00:00.000Z',
    }),
    makeTask({ id: 'd', due_date: '2026-12-01', due_time: '09:00' }),
  ];
  const stats = computeTaskStats(tasks, '2026-12-04', now);
  assert.equal(stats.total, 4);
  assert.equal(stats.completed, 1);
  assert.equal(stats.pending, 3);
  assert.equal(stats.overdue, 2);
  assert.equal(stats.today, 3);
  assert.equal(stats.todayCompleted, 1);
  assert.equal(stats.completionRate, 25);
  assert.deepEqual(computeTaskStats([], '2026-12-04', now), {
    total: 0,
    pending: 0,
    completed: 0,
    overdue: 0,
    today: 0,
    todayCompleted: 0,
    completionRate: 0,
  });
});

test('filterTasks applies search, status, priority and ordering', () => {
  const now = new Date(2026, 11, 4, 12, 0, 0);
  const tasks = [
    makeTask({ id: 'a', title: 'Write report', priority: 'high', due_time: '18:00' }),
    makeTask({
      id: 'b',
      title: 'Buy milk',
      priority: 'low',
      category_name: 'Shopping',
      due_time: '09:00',
    }),
    makeTask({
      id: 'c',
      title: 'Done item',
      completed: true,
      completed_at: '2026-12-04T03:00:00.000Z',
      due_time: '08:00',
    }),
  ];

  assert.deepEqual(
    filterTasks(tasks, { search: 'milk', now }).map((t) => t.id),
    ['b']
  );
  assert.deepEqual(
    filterTasks(tasks, { status: 'pending', now }).map((t) => t.id),
    ['b', 'a']
  );
  assert.deepEqual(
    filterTasks(tasks, { status: 'completed', now }).map((t) => t.id),
    ['c']
  );
  assert.deepEqual(
    filterTasks(tasks, { status: 'overdue', now }).map((t) => t.id),
    ['b']
  );
  assert.deepEqual(
    filterTasks(tasks, { priority: 'high', now }).map((t) => t.id),
    ['a']
  );
  assert.deepEqual(
    filterTasks(tasks, { category: 'Shopping', now }).map((t) => t.id),
    ['b']
  );
  assert.deepEqual(
    filterTasks(tasks, { sortBy: 'due_desc', now }).map((t) => t.id),
    ['a', 'b', 'c']
  );
  // Completed tasks always sort last.
  assert.equal(filterTasks(tasks, { now })[2].id, 'c');
});

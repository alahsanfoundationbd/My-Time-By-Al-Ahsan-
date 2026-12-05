import type { PriorityLevel, Task, TaskStats } from '../types/mytime';

const PRIORITY_RANK: Record<PriorityLevel, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export function taskDueTimestamp(task: Task): number | null {
  if (!task.due_date) return null;
  const time = task.due_time ? task.due_time.slice(0, 5) : '23:59';
  const parsed = new Date(`${task.due_date}T${time}:00Z`).getTime();
  return Number.isNaN(parsed) ? null : parsed;
}

export function isTaskOverdue(task: Task, now: Date = new Date()): boolean {
  if (task.completed) return false;
  const due = taskDueTimestamp(task);
  if (due === null) return false;
  // Compare calendar date/time, not UTC instant, so local tasks are not
  // marked overdue hours early or late.
  const dueDate = task.due_date as string;
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`;
  if (dueDate > today) return false;
  if (dueDate < today) return true;
  if (!task.due_time) return false;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const [h, m] = task.due_time.split(':').map(Number);
  return nowMinutes > h * 60 + m;
}

export function computeTaskStats(
  tasks: Task[],
  todayDate: string,
  now: Date = new Date()
): TaskStats {
  const total = tasks.length;
  const completed = tasks.filter((t) => t.completed).length;
  const pending = total - completed;
  const overdue = tasks.filter((t) => isTaskOverdue(t, now)).length;
  const today = tasks.filter((t) => t.due_date === todayDate).length;
  const todayCompleted = tasks.filter(
    (t) => t.due_date === todayDate && t.completed
  ).length;
  return {
    total,
    pending,
    completed,
    overdue,
    today,
    todayCompleted,
    completionRate: total > 0 ? Math.round((completed / total) * 100) : 0,
  };
}

export interface TaskFilterOptions {
  search?: string;
  status?: 'all' | 'pending' | 'completed' | 'overdue';
  priority?: 'all' | PriorityLevel;
  category?: string;
  sortBy?: 'due_asc' | 'due_desc' | 'priority' | 'created_desc';
  now?: Date;
}

export function filterTasks(tasks: Task[], options: TaskFilterOptions = {}): Task[] {
  const {
    search = '',
    status = 'all',
    priority = 'all',
    category = 'all',
    sortBy = 'due_asc',
    now = new Date(),
  } = options;
  const query = search.trim().toLowerCase();

  const filtered = tasks.filter((task) => {
    if (status === 'pending' && task.completed) return false;
    if (status === 'completed' && !task.completed) return false;
    if (status === 'overdue' && !isTaskOverdue(task, now)) return false;
    if (priority !== 'all' && task.priority !== priority) return false;
    if (category !== 'all' && task.category_name !== category) return false;
    if (query) {
      return (
        task.title.toLowerCase().includes(query) ||
        task.description.toLowerCase().includes(query) ||
        task.category_name.toLowerCase().includes(query)
      );
    }
    return true;
  });

  return [...filtered].sort((a, b) => {
    if (a.completed !== b.completed) return a.completed ? 1 : -1;
    if (sortBy === 'priority') {
      const diff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (diff !== 0) return diff;
    }
    if (sortBy === 'created_desc') {
      return b.created_at.localeCompare(a.created_at);
    }
    const aDue = a.due_date ? `${a.due_date} ${a.due_time || '23:59'}` : '9999-12-31';
    const bDue = b.due_date ? `${b.due_date} ${b.due_time || '23:59'}` : '9999-12-31';
    if (sortBy === 'due_desc') return bDue.localeCompare(aDue);
    return aDue.localeCompare(bDue);
  });
}

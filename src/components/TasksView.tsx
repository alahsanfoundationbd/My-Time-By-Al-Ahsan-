import React, { useMemo, useState } from 'react';
import { Check, Edit2, ListTodo, Plus, Search, Trash2, X } from 'lucide-react';
import type { LanguageCode, PriorityLevel, Task } from '../types/mytime';
import { TRANSLATIONS, formatPriorityLabel } from '../i18n/translations';
import { computeTaskStats, filterTasks, isTaskOverdue } from '../utils/tasks';

export interface TaskInput {
  title: string;
  description: string;
  priority: PriorityLevel;
  category_name: string;
  due_date: string | null;
  due_time: string | null;
}

interface TasksViewProps {
  tasks: Task[];
  today: string;
  language: LanguageCode;
  onCreateTask: (payload: TaskInput) => Promise<void>;
  onUpdateTask: (id: string, payload: Partial<TaskInput>) => Promise<void>;
  onToggleTask: (task: Task) => Promise<void>;
  onDeleteTask: (id: string) => Promise<void>;
}

const emptyForm = (today: string): TaskInput => ({
  title: '',
  description: '',
  priority: 'medium',
  category_name: 'General',
  due_date: today,
  due_time: '',
});

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  today,
  language,
  onCreateTask,
  onUpdateTask,
  onToggleTask,
  onDeleteTask,
}) => {
  const t = TRANSLATIONS[language];
  const bn = language === 'bn';
  const [form, setForm] = useState<TaskInput>(() => emptyForm(today));
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<'all' | 'pending' | 'completed' | 'overdue'>(
    'pending'
  );
  const [priority, setPriority] = useState<'all' | PriorityLevel>('all');
  const [sortBy, setSortBy] = useState<'due_asc' | 'due_desc' | 'priority' | 'created_desc'>(
    'due_asc'
  );
  const [busyId, setBusyId] = useState<string | null>(null);

  const stats = useMemo(() => computeTaskStats(tasks, today), [tasks, today]);

  const visible = useMemo(
    () =>
      filterTasks(tasks, {
        search,
        status,
        priority,
        sortBy,
      }),
    [tasks, search, status, priority, sortBy]
  );

  const startEdit = (task: Task) => {
    setEditingId(task.id);
    setError(null);
    setForm({
      title: task.title,
      description: task.description,
      priority: task.priority,
      category_name: task.category_name,
      due_date: task.due_date || '',
      due_time: task.due_time ? task.due_time.slice(0, 5) : '',
    });
  };

  const resetForm = () => {
    setEditingId(null);
    setForm(emptyForm(today));
    setError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    setError(null);
    const payload: TaskInput = {
      ...form,
      title: form.title.trim(),
      due_date: form.due_date || null,
      due_time: form.due_time || null,
    };
    try {
      if (editingId) {
        await onUpdateTask(editingId, payload);
      } else {
        await onCreateTask(payload);
      }
      resetForm();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save task.');
    } finally {
      setSaving(false);
    }
  };

  const runAction = async (id: string, action: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Task action failed.');
    } finally {
      setBusyId(null);
    }
  };

  const statusTabs: Array<{ id: typeof status; label: string }> = [
    { id: 'all', label: t.all },
    { id: 'pending', label: t.pending },
    { id: 'overdue', label: bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue' },
    { id: 'completed', label: t.completed },
  ];

  return (
    <div className="space-y-6">
      {/* Task statistics from real database records */}
      <section className="grid grid-cols-2 lg:grid-cols-5 gap-3">
        {[
          { label: bn ? 'মোট কাজ' : 'Total Tasks', value: stats.total },
          { label: t.pendingTasks, value: stats.pending },
          { label: t.completedTasks, value: stats.completed },
          { label: t.overdueTasks, value: stats.overdue },
          { label: bn ? 'সম্পন্নের হার' : 'Completion Rate', value: `${stats.completionRate}%` },
        ].map((item) => (
          <div
            key={item.label}
            className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-4"
          >
            <div className="text-xs font-medium text-[#000000]">{item.label}</div>
            <div className="text-2xl font-bold font-mono text-[#4A90E2] mt-1 tabular-nums">
              {item.value}
            </div>
          </div>
        ))}
      </section>

      {/* Create / edit task */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-3">
        <h2 className="text-base font-bold text-[#000000] flex items-center gap-2">
          <ListTodo className="w-5 h-5 text-[#4A90E2]" aria-hidden="true" />
          <span>
            {editingId
              ? bn
                ? 'কাজ সম্পাদনা করুন'
                : 'Edit Task'
              : bn
              ? 'নতুন কাজ যোগ করুন'
              : 'Add Task'}
          </span>
        </h2>

        {error && (
          <div role="alert" className="text-xs font-semibold text-[#000000]">
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-6 gap-3">
          <input
            type="text"
            required
            aria-label={t.title}
            placeholder={bn ? 'কাজের শিরোনাম...' : 'Task title...'}
            value={form.title}
            onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
            className="sm:col-span-3 px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
          <input
            type="text"
            aria-label={t.category}
            placeholder={bn ? 'ক্যাটাগরি' : 'Category'}
            value={form.category_name}
            onChange={(e) => setForm((f) => ({ ...f, category_name: e.target.value }))}
            className="px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
          <select
            aria-label={t.priority}
            value={form.priority}
            onChange={(e) =>
              setForm((f) => ({ ...f, priority: e.target.value as PriorityLevel }))
            }
            className="px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          >
            <option value="high">{formatPriorityLabel('high', language)}</option>
            <option value="medium">{formatPriorityLabel('medium', language)}</option>
            <option value="low">{formatPriorityLabel('low', language)}</option>
          </select>
          <div className="grid grid-cols-2 gap-2">
            <input
              type="date"
              aria-label={t.date}
              value={form.due_date || ''}
              onChange={(e) => setForm((f) => ({ ...f, due_date: e.target.value }))}
              className="px-2 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
            />
            <input
              type="time"
              aria-label={t.time}
              value={form.due_time || ''}
              onChange={(e) => setForm((f) => ({ ...f, due_time: e.target.value }))}
              className="px-2 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
            />
          </div>
          <input
            type="text"
            aria-label={t.description}
            placeholder={bn ? 'বিবরণ (ঐচ্ছিক)' : 'Description (optional)'}
            value={form.description}
            onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
            className="sm:col-span-4 px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
          <div className="sm:col-span-2 flex items-center gap-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              <Plus className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? '...' : editingId ? t.save : bn ? 'যোগ করুন' : 'Add'}</span>
            </button>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                aria-label={t.cancel}
                className="p-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </form>
      </section>

      {/* Filters */}
      <section className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[#4A90E2] absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label={bn ? 'কাজ খুঁজুন' : 'Search tasks'}
            placeholder={bn ? 'কাজ খুঁজুন...' : 'Search tasks...'}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-xl border border-[#4A90E2] bg-[#FFFFFF]">
            {statusTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatus(tab.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                  status === tab.id
                    ? 'bg-[#4A90E2] text-[#FFFFFF]'
                    : 'bg-[#FFFFFF] text-[#000000]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <select
            aria-label={t.priority}
            value={priority}
            onChange={(e) => setPriority(e.target.value as 'all' | PriorityLevel)}
            className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold"
          >
            <option value="all">
              {t.priority}: {t.all}
            </option>
            <option value="high">{formatPriorityLabel('high', language)}</option>
            <option value="medium">{formatPriorityLabel('medium', language)}</option>
            <option value="low">{formatPriorityLabel('low', language)}</option>
          </select>
          <select
            aria-label="Sort tasks"
            value={sortBy}
            onChange={(e) =>
              setSortBy(
                e.target.value as 'due_asc' | 'due_desc' | 'priority' | 'created_desc'
              )
            }
            className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold"
          >
            <option value="due_asc">{bn ? 'সময়: আগে থেকে' : 'Due: Soonest'}</option>
            <option value="due_desc">{bn ? 'সময়: পরে থেকে' : 'Due: Latest'}</option>
            <option value="priority">{bn ? 'গুরুত্ব অনুযায়ী' : 'Priority'}</option>
            <option value="created_desc">{bn ? 'নতুন আগে' : 'Newest'}</option>
          </select>
        </div>
      </section>

      {/* Task list */}
      {visible.length === 0 ? (
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-10 text-center">
          <p className="text-sm text-[#000000]">
            {tasks.length === 0
              ? bn
                ? 'এখনো কোনো কাজ যোগ করা হয়নি।'
                : 'No tasks yet. Add your first task above.'
              : bn
              ? 'এই ফিল্টারে কোনো কাজ পাওয়া যায়নি।'
              : 'No tasks match the current filters.'}
          </p>
        </div>
      ) : (
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] divide-y divide-[#4A90E2]">
          {visible.map((task) => {
            const overdue = isTaskOverdue(task);
            return (
              <div
                key={task.id}
                className="p-4 lg:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  <button
                    type="button"
                    disabled={busyId === task.id}
                    onClick={() => runAction(task.id, () => onToggleTask(task))}
                    aria-label={
                      task.completed
                        ? `${bn ? 'অসম্পন্ন করুন' : 'Mark pending'}: ${task.title}`
                        : `${t.complete}: ${task.title}`
                    }
                    className={`mt-0.5 w-6 h-6 rounded-lg border-2 border-[#4A90E2] flex items-center justify-center shrink-0 cursor-pointer ${
                      task.completed
                        ? 'bg-[#4A90E2] text-[#FFFFFF]'
                        : 'bg-[#FFFFFF] text-transparent'
                    }`}
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                  </button>

                  <div className="min-w-0">
                    <div
                      className={`text-sm font-bold text-[#000000] break-words ${
                        task.completed ? 'line-through' : ''
                      }`}
                    >
                      {task.title}
                    </div>
                    {task.description && (
                      <p className="text-xs text-[#000000] mt-0.5">{task.description}</p>
                    )}
                    <div className="text-xs text-[#000000] font-mono mt-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span>{task.category_name}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatPriorityLabel(task.priority, language)}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {task.due_date
                          ? `${task.due_date}${task.due_time ? ` ${task.due_time.slice(0, 5)}` : ''}`
                          : bn
                          ? 'তারিখ নেই'
                          : 'No due date'}
                      </span>
                      {overdue && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-bold">
                            {bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue'}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => startEdit(task)}
                    aria-label={`${t.edit} ${task.title}`}
                    className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={busyId === task.id}
                    onClick={() => runAction(task.id, () => onDeleteTask(task.id))}
                    aria-label={`${t.delete} ${task.title}`}
                    className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer disabled:opacity-60"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  Edit2,
  ListTodo,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import type { LanguageCode, PriorityLevel, Task, TaskStatus } from '../types/mytime';
import { getTodayDateInTimezone } from '../utils/timezone';
import { computeTaskStats, isTaskOverdue } from '../utils/productivity';

export interface TaskFormPayload {
  title: string;
  description: string;
  category_name: string;
  priority: PriorityLevel;
  status: TaskStatus;
  progress: number;
  due_date: string | null;
  is_important: boolean;
}

interface TasksViewProps {
  tasks: Task[];
  tasksAvailable: boolean;
  categories: string[];
  timezone: string;
  language: LanguageCode;
  onCreate: (payload: TaskFormPayload) => Promise<void>;
  onUpdate: (id: string, patch: Partial<TaskFormPayload> & { archived?: boolean }) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

type ListFilter = 'pending' | 'in_progress' | 'completed' | 'overdue' | 'archived' | 'all';

const emptyForm = (today: string): TaskFormPayload => ({
  title: '',
  description: '',
  category_name: 'General',
  priority: 'medium',
  status: 'todo',
  progress: 0,
  due_date: today,
  is_important: false,
});

const PRIORITY_RANK: Record<PriorityLevel, number> = { high: 0, medium: 1, low: 2 };

export const TasksView: React.FC<TasksViewProps> = ({
  tasks,
  tasksAvailable,
  categories,
  timezone,
  language,
  onCreate,
  onUpdate,
  onDelete,
}) => {
  const bn = language === 'bn';
  const today = getTodayDateInTimezone(timezone);
  const stats = computeTaskStats(tasks, today);

  const [filter, setFilter] = useState<ListFilter>('pending');
  const [search, setSearch] = useState('');
  const [priority, setPriority] = useState<'all' | PriorityLevel>('all');
  const [category, setCategory] = useState('all');
  const [sortBy, setSortBy] = useState<'due' | 'priority' | 'created' | 'progress'>('due');

  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<TaskFormPayload>(() => emptyForm(today));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const allCategories = useMemo(() => {
    const set = new Set<string>(['General', ...categories]);
    tasks.forEach((t) => set.add(t.category_name));
    return Array.from(set).sort();
  }, [tasks, categories]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = tasks.filter((t) => {
      if (filter === 'archived') {
        if (!t.archived_at) return false;
      } else if (t.archived_at) return false;
      if (filter === 'pending' && t.status === 'done') return false;
      if (filter === 'in_progress' && t.status !== 'in_progress') return false;
      if (filter === 'completed' && t.status !== 'done') return false;
      if (filter === 'overdue' && !isTaskOverdue(t, today)) return false;
      if (priority !== 'all' && t.priority !== priority) return false;
      if (category !== 'all' && t.category_name !== category) return false;
      if (q && !`${t.title} ${t.description} ${t.category_name}`.toLowerCase().includes(q)) return false;
      return true;
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'priority') return PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (sortBy === 'created') return b.created_at.localeCompare(a.created_at);
      if (sortBy === 'progress') return b.progress - a.progress;
      return (a.due_date || '9999-12-31').localeCompare(b.due_date || '9999-12-31');
    });
  }, [tasks, filter, search, priority, category, sortBy, today]);

  const openCreate = () => {
    setEditingId(null);
    setForm(emptyForm(today));
    setError(null);
    setFormOpen(true);
  };

  const openEdit = (t: Task) => {
    setEditingId(t.id);
    setForm({
      title: t.title,
      description: t.description,
      category_name: t.category_name,
      priority: t.priority,
      status: t.status,
      progress: t.progress,
      due_date: t.due_date,
      is_important: t.is_important,
    });
    setError(null);
    setFormOpen(true);
  };

  const run = async (fn: () => Promise<void>, success: string) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(success);
      return true;
    } catch (err) {
      setError(err instanceof Error ? err.message : bn ? 'কাজটি সম্পন্ন হয়নি।' : 'Action failed.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const commitProgress = (t: Task, value: number) => {
    if (value === t.progress) return;
    void run(() => onUpdate(t.id, { progress: value }), bn ? 'অগ্রগতি সেভ হয়েছে।' : 'Progress saved.');
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim()) {
      setError(bn ? 'টাস্কের নাম দিন।' : 'Task title is required.');
      return;
    }
    const payload = { ...form, title: form.title.trim() };
    const ok = await run(
      () => (editingId ? onUpdate(editingId, payload) : onCreate(payload)),
      editingId ? (bn ? 'টাস্ক আপডেট হয়েছে।' : 'Task updated.') : bn ? 'টাস্ক যোগ হয়েছে।' : 'Task added.'
    );
    if (ok) setFormOpen(false);
  };

  const filters: Array<{ id: ListFilter; label: string; count?: number }> = [
    { id: 'pending', label: bn ? 'বাকি' : 'Pending', count: stats.pending },
    { id: 'in_progress', label: bn ? 'চলমান' : 'In progress', count: stats.inProgress },
    { id: 'completed', label: bn ? 'সম্পন্ন' : 'Completed', count: stats.done },
    { id: 'overdue', label: bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue', count: stats.overdue },
    { id: 'archived', label: bn ? 'আর্কাইভ' : 'Archived' },
    { id: 'all', label: bn ? 'সব' : 'All' },
  ];

  if (!tasksAvailable) {
    return (
      <div className="border border-gray-200 rounded-2xl p-6 bg-white shadow-sm">
        <h2 className="text-lg font-bold text-gray-800">{bn ? 'টাস্ক' : 'Tasks'}</h2>
        <p className="text-sm text-gray-800 mt-2">
          {bn
            ? 'টাস্ক টেবিল এখনো ডাটাবেসে তৈরি হয়নি। supabase/migrations/006_tasks_admin_notification_hardening.sql চালাতে হবে।'
            : 'The tasks table does not exist yet. Run supabase/migrations/006_tasks_admin_notification_hardening.sql.'}
        </p>
      </div>
    );
  }

  const inputCls =
    'w-full rounded-xl border border-gray-300 px-3 py-2 text-sm text-gray-800 bg-white focus:outline-none focus:ring-2 focus:ring-primary';

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <ListTodo className="w-5 h-5 text-primary" aria-hidden="true" />
            {bn ? 'টাস্ক ম্যানেজমেন্ট' : 'Task Management'}
          </h2>
          <p className="text-sm text-gray-500">
            {bn
              ? `সম্পন্নের হার ${stats.completionRate}% · গড় অগ্রগতি ${stats.avgProgress}%`
              : `Completion ${stats.completionRate}% · Average progress ${stats.avgProgress}%`}
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer transition hover:opacity-90"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          {bn ? 'নতুন টাস্ক' : 'New Task'}
        </button>
      </header>

      <section className="grid grid-cols-2 md:grid-cols-5 gap-3" aria-label={bn ? 'টাস্ক পরিসংখ্যান' : 'Task statistics'}>
        {[
          { l: bn ? 'মোট' : 'Total', v: stats.total },
          { l: bn ? 'সম্পন্ন' : 'Completed', v: stats.done },
          { l: bn ? 'বাকি' : 'Pending', v: stats.pending },
          { l: bn ? 'আজ শেষ করতে হবে' : 'Due today', v: stats.dueToday },
          { l: bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue', v: stats.overdue },
        ].map((m) => (
          <div key={m.l} className="rounded-2xl border border-gray-200 p-4 bg-white shadow-sm">
            <div className="text-xs font-semibold text-gray-800">{m.l}</div>
            <div className="text-2xl font-bold text-gray-800">{m.v}</div>
          </div>
        ))}
      </section>

      <div className="h-2 rounded-full bg-white border border-gray-200 overflow-hidden" aria-hidden="true">
        <div className="h-full bg-primary transition-all" style={{ width: `${stats.completionRate}%` }} />
      </div>

      {notice && (
        <p role="status" className="text-sm font-semibold text-primary">
          {notice}
        </p>
      )}
      {error && !formOpen && (
        <p role="alert" className="text-sm font-semibold text-gray-800 border border-gray-300 rounded-xl px-3 py-2">
          {error}
        </p>
      )}

      <section className="border border-gray-200 rounded-2xl p-4 bg-white space-y-3 shadow-sm">
        <div className="flex flex-wrap gap-2" role="tablist">
          {filters.map((f) => (
            <button
              key={f.id}
              type="button"
              role="tab"
              aria-selected={filter === f.id}
              onClick={() => setFilter(f.id)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold border border-gray-200 cursor-pointer ${
                filter === f.id ? 'bg-primary text-white' : 'bg-white text-gray-800'
              }`}
            >
              {f.label}
              {f.count !== undefined && ` (${f.count})`}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <label className="relative md:col-span-1">
            <span className="sr-only">{bn ? 'খুঁজুন' : 'Search'}</span>
            <Search className="w-4 h-4 text-primary absolute left-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={bn ? 'টাস্ক খুঁজুন...' : 'Search tasks...'}
              className={`${inputCls} pl-9`}
            />
          </label>
          <select aria-label={bn ? 'অগ্রাধিকার' : 'Priority'} value={priority} onChange={(e) => setPriority(e.target.value as 'all' | PriorityLevel)} className={inputCls}>
            <option value="all">{bn ? 'সব অগ্রাধিকার' : 'All priorities'}</option>
            <option value="high">{bn ? 'উচ্চ' : 'High'}</option>
            <option value="medium">{bn ? 'মাঝারি' : 'Medium'}</option>
            <option value="low">{bn ? 'নিম্ন' : 'Low'}</option>
          </select>
          <select aria-label={bn ? 'ক্যাটাগরি' : 'Category'} value={category} onChange={(e) => setCategory(e.target.value)} className={inputCls}>
            <option value="all">{bn ? 'সব ক্যাটাগরি' : 'All categories'}</option>
            {allCategories.map((c) => (
              <option key={c} value={c}>{c}</option>
            ))}
          </select>
          <select aria-label={bn ? 'সাজান' : 'Sort'} value={sortBy} onChange={(e) => setSortBy(e.target.value as typeof sortBy)} className={inputCls}>
            <option value="due">{bn ? 'শেষ তারিখ অনুযায়ী' : 'By due date'}</option>
            <option value="priority">{bn ? 'অগ্রাধিকার অনুযায়ী' : 'By priority'}</option>
            <option value="created">{bn ? 'নতুন আগে' : 'Newest first'}</option>
            <option value="progress">{bn ? 'অগ্রগতি অনুযায়ী' : 'By progress'}</option>
          </select>
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="border border-dashed border-gray-200 rounded-2xl p-8 text-center text-sm text-gray-800 shadow-sm">
          {tasks.length === 0
            ? bn ? 'এখনো কোনো টাস্ক নেই। "নতুন টাস্ক" দিয়ে শুরু করুন।' : 'No tasks yet. Start with "New Task".'
            : bn ? 'এই ফিল্টারে কোনো টাস্ক নেই।' : 'No tasks match these filters.'}
        </div>
      ) : (
        <ul className="space-y-3">
          {filtered.map((t) => {
            const overdue = isTaskOverdue(t, today);
            const done = t.status === 'done';
            return (
              <li key={t.id} className={`rounded-2xl p-4 bg-white shadow-sm transition hover:shadow-md ${overdue ? 'border border-red-200 ring-1 ring-red-100' : 'border border-gray-200'}`}>
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    disabled={busy || !!t.archived_at}
                    onClick={() =>
                      void run(
                        () => onUpdate(t.id, { status: done ? 'todo' : 'done' }),
                        done ? (bn ? 'টাস্ক আবার খোলা হয়েছে।' : 'Task reopened.') : bn ? 'টাস্ক সম্পন্ন হয়েছে।' : 'Task completed.'
                      )
                    }
                    aria-label={done ? (bn ? 'আবার খুলুন' : 'Reopen') : bn ? 'সম্পন্ন করুন' : 'Mark complete'}
                    className={`mt-0.5 w-6 h-6 rounded-lg border-2 border-gray-200 flex items-center justify-center shrink-0 cursor-pointer ${done ? 'bg-primary border-primary' : 'bg-white'}`}
                  >
                    {done && <Check className="w-4 h-4 text-white" aria-hidden="true" />}
                  </button>
                  <div className="flex-1 min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className={`text-sm font-bold text-gray-800 ${done ? 'line-through' : ''}`}>{t.title}</h3>
                      {t.is_important && <Star className="w-4 h-4 text-primary fill-[#4A90E2]" aria-label={bn ? 'গুরুত্বপূর্ণ' : 'Important'} />}
                      <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full border border-gray-300 text-gray-800">
                        {t.priority === 'high' ? (bn ? 'উচ্চ' : 'High') : t.priority === 'low' ? (bn ? 'নিম্ন' : 'Low') : bn ? 'মাঝারি' : 'Medium'}
                      </span>
                      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-primary text-white">{t.category_name}</span>
                      {overdue && <span className="text-[10px] font-bold text-primary">{bn ? 'মেয়াদোত্তীর্ণ' : 'Overdue'}</span>}
                    </div>
                    {t.description && <p className="text-xs text-gray-800 whitespace-pre-wrap">{t.description}</p>}
                    <div className="text-xs text-gray-800">
                      {bn ? 'শেষ তারিখ: ' : 'Due: '}
                      {t.due_date || (bn ? 'নেই' : 'none')}
                      {' · '}
                      {t.status === 'in_progress' ? (bn ? 'চলমান' : 'In progress') : done ? (bn ? 'সম্পন্ন' : 'Done') : bn ? 'শুরু হয়নি' : 'To do'}
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                      <label className="sr-only" htmlFor={`progress-${t.id}`}>{bn ? 'অগ্রগতি' : 'Progress'}</label>
                      <input
                        id={`progress-${t.id}`}
                        type="range"
                        min={0}
                        max={100}
                        step={10}
                        key={`${t.id}-${t.progress}`}
                        defaultValue={t.progress}
                        disabled={busy || !!t.archived_at}
                        onPointerUp={(e) => commitProgress(t, Number(e.currentTarget.value))}
                        onKeyUp={(e) => commitProgress(t, Number(e.currentTarget.value))}
                        className="flex-1 accent-[#4A90E2]"
                      />
                      <span className="text-xs font-mono w-10 text-right text-gray-800">{t.progress}%</span>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1">
                    {!t.archived_at && (
                      <button type="button" onClick={() => openEdit(t)} aria-label={bn ? 'এডিট' : 'Edit'} className="p-2 rounded-lg border border-gray-300 text-primary cursor-pointer">
                        <Edit2 className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                    {(done || t.archived_at) && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          void run(
                            () => onUpdate(t.id, { archived: !t.archived_at }),
                            t.archived_at ? (bn ? 'আর্কাইভ থেকে ফেরানো হয়েছে।' : 'Restored.') : bn ? 'আর্কাইভ করা হয়েছে।' : 'Archived.'
                          )
                        }
                        aria-label={t.archived_at ? (bn ? 'ফেরান' : 'Restore') : bn ? 'আর্কাইভ' : 'Archive'}
                        className="p-2 rounded-lg border border-gray-300 text-primary cursor-pointer"
                      >
                        {t.archived_at ? <ArchiveRestore className="w-4 h-4" aria-hidden="true" /> : <Archive className="w-4 h-4" aria-hidden="true" />}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        if (window.confirm(bn ? `"${t.title}" মুছে ফেলবেন?` : `Delete "${t.title}"?`)) {
                          void run(() => onDelete(t.id), bn ? 'টাস্ক মুছে ফেলা হয়েছে।' : 'Task deleted.');
                        }
                      }}
                      aria-label={bn ? 'মুছুন' : 'Delete'}
                      className="p-2 rounded-lg border border-gray-300 text-gray-800 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {formOpen && (
        <div role="dialog" aria-modal="true" aria-labelledby="task-form-title" className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
          <form onSubmit={submit} className="w-full sm:max-w-lg bg-white rounded-t-2xl sm:rounded-2xl border border-gray-200 shadow-xl p-5 space-y-3 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 id="task-form-title" className="text-lg font-bold text-gray-800">
                {editingId ? (bn ? 'টাস্ক এডিট' : 'Edit Task') : bn ? 'নতুন টাস্ক' : 'New Task'}
              </h2>
              <button type="button" onClick={() => setFormOpen(false)} aria-label={bn ? 'বন্ধ' : 'Close'} className="p-2 cursor-pointer">
                <X className="w-5 h-5 text-gray-800" aria-hidden="true" />
              </button>
            </div>
            <label className="block text-xs font-semibold text-gray-800">
              {bn ? 'নাম *' : 'Title *'}
              <input value={form.title} maxLength={300} onChange={(e) => setForm({ ...form, title: e.target.value })} className={`${inputCls} mt-1`} autoFocus />
            </label>
            <label className="block text-xs font-semibold text-gray-800">
              {bn ? 'বিবরণ' : 'Description'}
              <textarea value={form.description} maxLength={4000} rows={3} onChange={(e) => setForm({ ...form, description: e.target.value })} className={`${inputCls} mt-1`} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs font-semibold text-gray-800">
                {bn ? 'শেষ তারিখ' : 'Due date'}
                <input type="date" value={form.due_date || ''} onChange={(e) => setForm({ ...form, due_date: e.target.value || null })} className={`${inputCls} mt-1`} />
              </label>
              <label className="block text-xs font-semibold text-gray-800">
                {bn ? 'ক্যাটাগরি' : 'Category'}
                <input list="task-categories" value={form.category_name} maxLength={100} onChange={(e) => setForm({ ...form, category_name: e.target.value })} className={`${inputCls} mt-1`} />
                <datalist id="task-categories">
                  {allCategories.map((c) => (
                    <option key={c} value={c} />
                  ))}
                </datalist>
              </label>
              <label className="block text-xs font-semibold text-gray-800">
                {bn ? 'অগ্রাধিকার' : 'Priority'}
                <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value as PriorityLevel })} className={`${inputCls} mt-1`}>
                  <option value="high">{bn ? 'উচ্চ' : 'High'}</option>
                  <option value="medium">{bn ? 'মাঝারি' : 'Medium'}</option>
                  <option value="low">{bn ? 'নিম্ন' : 'Low'}</option>
                </select>
              </label>
              <label className="block text-xs font-semibold text-gray-800">
                {bn ? 'অবস্থা' : 'Status'}
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as TaskStatus })} className={`${inputCls} mt-1`}>
                  <option value="todo">{bn ? 'শুরু হয়নি' : 'To do'}</option>
                  <option value="in_progress">{bn ? 'চলমান' : 'In progress'}</option>
                  <option value="done">{bn ? 'সম্পন্ন' : 'Done'}</option>
                </select>
              </label>
            </div>
            <label className="block text-xs font-semibold text-gray-800">
              {bn ? `অগ্রগতি: ${form.progress}%` : `Progress: ${form.progress}%`}
              <input type="range" min={0} max={100} step={5} value={form.progress} onChange={(e) => setForm({ ...form, progress: Number(e.target.value) })} className="w-full accent-[#4A90E2] mt-1" />
            </label>
            <label className="flex items-center gap-2 text-sm text-gray-800">
              <input type="checkbox" checked={form.is_important} onChange={(e) => setForm({ ...form, is_important: e.target.checked })} className="accent-[#4A90E2] w-4 h-4" />
              {bn ? 'গুরুত্বপূর্ণ টাস্ক' : 'Important task'}
            </label>
            {error && <p role="alert" className="text-sm font-semibold text-gray-800">{error}</p>}
            <div className="flex gap-2 pt-2">
              <button type="button" onClick={() => setFormOpen(false)} className="flex-1 py-2.5 rounded-xl border border-gray-300 text-sm font-semibold text-gray-800 cursor-pointer">
                {bn ? 'বাতিল' : 'Cancel'}
              </button>
              <button type="submit" disabled={busy} className="flex-1 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold disabled:opacity-50 cursor-pointer transition hover:opacity-90">
                {busy ? '...' : bn ? 'সেভ করুন' : 'Save'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

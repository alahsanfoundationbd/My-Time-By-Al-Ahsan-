import React, { useMemo, useState } from 'react';
import { Archive, ArchiveRestore, Check, Edit2, Plus, Search, Trash2 } from 'lucide-react';
import type { LanguageCode, PriorityLevel, Reminder } from '../types/mytime';
import {
  TRANSLATIONS,
  formatPriorityLabel,
  formatRepeatLabel,
} from '../i18n/translations';

interface RemindersViewProps {
  reminders: Reminder[];
  language: LanguageCode;
  onNewReminder: () => void;
  onEditReminder: (r: Reminder) => void;
  onCompleteReminder: (id: string) => Promise<void>;
  onSnoozeReminder: (id: string, minutes: number) => Promise<void>;
  onToggleEnabled: (r: Reminder) => Promise<void>;
  onDeleteReminder: (id: string) => Promise<void>;
  onArchiveReminder?: (id: string, archived: boolean) => Promise<void>;
}

const PRIORITY_RANK: Record<PriorityLevel, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export const RemindersView: React.FC<RemindersViewProps> = ({
  reminders,
  language,
  onNewReminder,
  onEditReminder,
  onCompleteReminder,
  onSnoozeReminder,
  onToggleEnabled,
  onDeleteReminder,
  onArchiveReminder,
}) => {
  const t = TRANSLATIONS[language];
  const bn = language === 'bn';
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'pending' | 'overdue' | 'completed' | 'archived'
  >('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [priorityFilter, setPriorityFilter] = useState<'all' | PriorityLevel>('all');
  const [sortBy, setSortBy] = useState<'due_asc' | 'due_desc' | 'priority'>('due_asc');
  const [snoozeTarget, setSnoozeTarget] = useState<string | null>(null);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const r of reminders) {
      if (r.category_name) set.add(r.category_name);
    }
    return Array.from(set).sort();
  }, [reminders]);

  const nowIso = new Date().toISOString();

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = reminders.filter((r) => {
      const isArchived = Boolean(r.archived_at);
      if (statusFilter === 'archived') {
        if (!isArchived) return false;
      } else if (isArchived) {
        return false;
      }
      const isOverdue =
        (r.status === 'pending' || r.status === 'snoozed') && r.due_at_utc < nowIso;
      if (statusFilter === 'pending' && r.status === 'completed') return false;
      if (statusFilter === 'completed' && r.status !== 'completed') return false;
      if (statusFilter === 'overdue' && !isOverdue) return false;
      if (categoryFilter !== 'all' && r.category_name !== categoryFilter) return false;
      if (priorityFilter !== 'all' && r.priority !== priorityFilter) return false;
      if (q) {
        return (
          r.title.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          r.category_name.toLowerCase().includes(q)
        );
      }
      return true;
    });

    return [...list].sort((a, b) => {
      if (sortBy === 'due_desc') return b.due_at_utc.localeCompare(a.due_at_utc);
      if (sortBy === 'priority') {
        const diff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (diff !== 0) return diff;
      }
      return a.due_at_utc.localeCompare(b.due_at_utc);
    });
  }, [reminders, search, statusFilter, categoryFilter, priorityFilter, sortBy, nowIso]);

  const hasFilters =
    Boolean(search) ||
    statusFilter !== 'all' ||
    categoryFilter !== 'all' ||
    priorityFilter !== 'all';

  return (
    <div className="space-y-5">
      {/* Search + Status Tabs + New Reminder */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-4 h-4 text-[#4A90E2] absolute left-3.5 top-1/2 -translate-y-1/2"
            aria-hidden="true"
          />
          <input
            type="search"
            aria-label={t.searchPlaceholder}
            placeholder={t.searchPlaceholder}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-xl border border-[#4A90E2] bg-[#FFFFFF]">
            {(['all', 'pending', 'overdue', 'completed', 'archived'] as const).map((tab) => {
              const active = statusFilter === tab;
              const label =
                tab === 'all'
                  ? t.all
                  : tab === 'pending'
                  ? t.pending
                  : tab === 'overdue'
                  ? bn
                    ? 'মেয়াদোত্তীর্ণ'
                    : 'Overdue'
                  : t.completed;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    active
                      ? 'bg-[#4A90E2] text-[#FFFFFF]'
                      : 'bg-[#FFFFFF] text-[#000000]'
                  }`}
                >
                  {label}
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={onNewReminder}
            className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{t.newReminder}</span>
          </button>
        </div>
      </div>

      {/* Category, Priority & Sort Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <select
          aria-label={t.category}
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold"
        >
          <option value="all">
            {t.category}: {t.all}
          </option>
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat}
            </option>
          ))}
        </select>

        <select
          aria-label={t.priority}
          value={priorityFilter}
          onChange={(e) => setPriorityFilter(e.target.value as 'all' | PriorityLevel)}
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
          aria-label="Sort reminders"
          value={sortBy}
          onChange={(e) =>
            setSortBy(e.target.value as 'due_asc' | 'due_desc' | 'priority')
          }
          className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold"
        >
          <option value="due_asc">
            {bn ? 'সময়: আগে থেকে পরে' : 'Sort: Soonest First'}
          </option>
          <option value="due_desc">
            {bn ? 'সময়: নতুন আগে' : 'Sort: Latest First'}
          </option>
          <option value="priority">
            {bn ? 'গুরুত্ব: উচ্চ থেকে সাধারণ' : 'Sort: Priority High → Low'}
          </option>
        </select>

        {hasFilters && (
          <button
            type="button"
            onClick={() => {
              setSearch('');
              setStatusFilter('all');
              setCategoryFilter('all');
              setPriorityFilter('all');
            }}
            className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] text-xs font-semibold cursor-pointer"
          >
            {bn ? 'ফিল্টার রিসেট' : 'Reset Filters'}
          </button>
        )}

        <span className="text-xs font-mono text-[#000000] ml-auto tabular-nums">
          {filtered.length} / {reminders.length}
        </span>
      </div>

      {filtered.length === 0 ? (
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-10 text-center space-y-3">
          <p className="text-sm text-[#000000]">
            {bn ? 'কোনো রিমাইন্ডার পাওয়া যায়নি।' : 'No reminders match your filter.'}
          </p>
          <button
            type="button"
            onClick={onNewReminder}
            className="px-4 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer"
          >
            {t.newReminder}
          </button>
        </div>
      ) : (
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] divide-y divide-[#4A90E2]">
          {filtered.map((r) => {
            const isOverdue =
              (r.status === 'pending' || r.status === 'snoozed') &&
              r.due_at_utc < nowIso;
            return (
              <div
                key={r.id}
                className="p-4 lg:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`text-base font-bold text-[#000000] ${
                        r.status === 'completed' ? 'line-through' : ''
                      }`}
                    >
                      {r.title}
                    </span>
                  </div>
                  {r.description && (
                    <p className="text-sm text-[#000000]">{r.description}</p>
                  )}
                  <div className="text-xs text-[#000000] font-mono flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span>
                      {r.due_date} {r.due_time} ({r.timezone})
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{r.category_name}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatPriorityLabel(r.priority, language)}</span>
                    <span aria-hidden="true">·</span>
                    <span>{formatRepeatLabel(r.repeat_type, language)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {r.advance_minutes.length}{' '}
                      {bn ? 'টি অ্যালার্ট' : 'alerts'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-semibold text-[#4A90E2]">
                      {isOverdue
                        ? bn
                          ? 'মেয়াদোত্তীর্ণ'
                          : 'Overdue'
                        : r.status === 'completed'
                        ? t.completed
                        : r.status === 'snoozed'
                        ? t.snooze
                        : r.is_enabled
                        ? t.active
                        : t.inactive}
                    </span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {r.status !== 'completed' && (
                    <>
                      <button
                        type="button"
                        onClick={() => onCompleteReminder(r.id)}
                        aria-label={`${t.complete} ${r.title}`}
                        className="flex items-center gap-1 px-3 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t.complete}</span>
                      </button>

                      <div className="relative">
                        <button
                          type="button"
                          onClick={() =>
                            setSnoozeTarget(snoozeTarget === r.id ? null : r.id)
                          }
                          aria-label={`${t.snooze} ${r.title}`}
                          className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
                        >
                          {t.snooze}
                        </button>
                        {snoozeTarget === r.id && (
                          <div className="absolute right-0 mt-1 z-20 w-32 border-2 border-[#4A90E2] rounded-xl bg-[#FFFFFF] p-1 space-y-1">
                            {[5, 10, 30, 60].map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={async () => {
                                  setSnoozeTarget(null);
                                  await onSnoozeReminder(r.id, m);
                                }}
                                className="w-full text-left px-3 py-1.5 rounded-lg text-xs font-mono text-[#000000] hover:bg-[#4A90E2] hover:text-[#FFFFFF] cursor-pointer"
                              >
                                +{m} min
                              </button>
                            ))}
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => onToggleEnabled(r)}
                        className="px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
                      >
                        {r.is_enabled ? t.disable : t.enable}
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => onEditReminder(r)}
                    aria-label={`${t.edit} ${r.title}`}
                    className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" aria-hidden="true" />
                  </button>

                  {onArchiveReminder && (
                    <button
                      type="button"
                      onClick={() => void onArchiveReminder(r.id, !r.archived_at)}
                      aria-label={`${r.archived_at ? (bn ? 'আর্কাইভ থেকে ফেরান' : 'Unarchive') : bn ? 'আর্কাইভ' : 'Archive'} ${r.title}`}
                      title={r.archived_at ? (bn ? 'আর্কাইভ থেকে ফেরান' : 'Unarchive') : bn ? 'আর্কাইভ' : 'Archive'}
                      className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
                    >
                      {r.archived_at ? <ArchiveRestore className="w-4 h-4" aria-hidden="true" /> : <Archive className="w-4 h-4" aria-hidden="true" />}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      if (window.confirm(bn ? `"${r.title}" মুছে ফেলবেন?` : `Delete "${r.title}"?`)) void onDeleteReminder(r.id);
                    }}
                    aria-label={`${t.delete} ${r.title}`}
                    className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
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

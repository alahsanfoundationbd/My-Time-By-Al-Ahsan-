import React, { useMemo, useState } from 'react';
import { Check, Edit2, Plus, Search, Trash2 } from 'lucide-react';
import type { LanguageCode, Reminder } from '../types/mytime';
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
}

export const RemindersView: React.FC<RemindersViewProps> = ({
  reminders,
  language,
  onNewReminder,
  onEditReminder,
  onCompleteReminder,
  onSnoozeReminder,
  onToggleEnabled,
  onDeleteReminder,
}) => {
  const t = TRANSLATIONS[language];
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed'>('all');
  const [snoozeTarget, setSnoozeTarget] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return reminders.filter((r) => {
      if (statusFilter === 'pending' && r.status === 'completed') return false;
      if (statusFilter === 'completed' && r.status !== 'completed') return false;
      if (q) {
        return (
          r.title.toLowerCase().includes(q) ||
          r.description.toLowerCase().includes(q) ||
          r.category_name.toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [reminders, search, statusFilter]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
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

        <div className="flex items-center gap-2">
          <div className="flex items-center p-1 rounded-xl border border-[#4A90E2] bg-[#FFFFFF]">
            {(['all', 'pending', 'completed'] as const).map((tab) => {
              const active = statusFilter === tab;
              const label =
                tab === 'all' ? t.all : tab === 'pending' ? t.pending : t.completed;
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

      {filtered.length === 0 ? (
        <div className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-10 text-center space-y-3">
          <p className="text-sm text-[#000000]">
            {language === 'bn'
              ? 'কোনো রিমাইন্ডার পাওয়া যায়নি।'
              : 'No reminders match your filter.'}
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
          {filtered.map((r) => (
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
                    {language === 'bn' ? 'টি অ্যালার্ট' : 'alerts'}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-semibold text-[#4A90E2]">
                    {r.status === 'completed'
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

                <button
                  type="button"
                  onClick={() => onDeleteReminder(r.id)}
                  aria-label={`${t.delete} ${r.title}`}
                  className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

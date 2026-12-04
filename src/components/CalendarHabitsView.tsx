import React, { useMemo, useState } from 'react';
import { CalendarDays, Check, Plus, Trash2 } from 'lucide-react';
import type {
  Habit,
  HabitFrequency,
  HabitLog,
  LanguageCode,
  Reminder,
} from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';
import {
  addDaysToDateString,
  getTodayDateInTimezone,
} from '../utils/timezone';

interface CalendarHabitsViewProps {
  reminders: Reminder[];
  habits: Habit[];
  habitLogs: HabitLog[];
  timezone: string;
  language: LanguageCode;
  onEditReminder: (r: Reminder) => void;
  onCompleteReminder: (id: string) => Promise<void>;
  onDeleteReminder: (id: string) => Promise<void>;
  onCreateHabit: (payload: {
    title: string;
    frequency: HabitFrequency;
    target_time: string | null;
  }) => Promise<void>;
  onDeleteHabit: (id: string) => Promise<void>;
  onToggleHabit: (payload: {
    habitId: string;
    log_date: string;
    completed: boolean;
  }) => Promise<void>;
}

export const CalendarHabitsView: React.FC<CalendarHabitsViewProps> = ({
  reminders,
  habits,
  habitLogs,
  timezone,
  language,
  onEditReminder,
  onCompleteReminder,
  onDeleteReminder,
  onCreateHabit,
  onDeleteHabit,
  onToggleHabit,
}) => {
  const t = TRANSLATIONS[language];
  const today = getTodayDateInTimezone(timezone);

  const [viewMode, setViewMode] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [selectedDate, setSelectedDate] = useState(today);
  const [habitTitle, setHabitTitle] = useState('');
  const [habitFreq, setHabitFreq] = useState<HabitFrequency>('daily');
  const [habitTime, setHabitTime] = useState('07:00');
  const [addingHabit, setAddingHabit] = useState(false);

  const monthDates = useMemo(() => {
    const [y, m] = selectedDate.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const pad = (n: number) => String(n).padStart(2, '0');
    const result: string[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      result.push(`${y}-${pad(m)}-${pad(d)}`);
    }
    return result;
  }, [selectedDate]);

  const weekDates = useMemo(() => {
    return Array.from({ length: 7 }).map((_, i) =>
      addDaysToDateString(selectedDate, i - 3)
    );
  }, [selectedDate]);

  const visibleDates =
    viewMode === 'daily'
      ? [selectedDate]
      : viewMode === 'weekly'
      ? weekDates
      : monthDates;

  const selectedDayReminders = reminders.filter(
    (r) => r.due_date === selectedDate
  );

  const handleAddHabit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!habitTitle.trim()) return;
    setAddingHabit(true);
    try {
      await onCreateHabit({
        title: habitTitle.trim(),
        frequency: habitFreq,
        target_time: habitTime || null,
      });
      setHabitTitle('');
    } finally {
      setAddingHabit(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Interactive Calendar */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-bold text-[#000000] flex items-center gap-2">
            <CalendarDays className="w-5 h-5 text-[#4A90E2]" aria-hidden="true" />
            <span>{t.navCalendar}</span>
          </h2>

          <div className="flex items-center gap-2">
            <input
              type="date"
              aria-label={t.date}
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              className="px-3 py-1.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
            />
            <div className="flex items-center p-1 rounded-xl border border-[#4A90E2] bg-[#FFFFFF]">
              {(['daily', 'weekly', 'monthly'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setViewMode(mode)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                    viewMode === mode
                      ? 'bg-[#4A90E2] text-[#FFFFFF]'
                      : 'bg-[#FFFFFF] text-[#000000]'
                  }`}
                >
                  {mode === 'daily'
                    ? t.dailyView
                    : mode === 'weekly'
                    ? t.weeklyView
                    : t.monthlyView}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div
          className={`grid gap-2 ${
            viewMode === 'daily'
              ? 'grid-cols-1'
              : viewMode === 'weekly'
              ? 'grid-cols-2 sm:grid-cols-7'
              : 'grid-cols-4 sm:grid-cols-7'
          }`}
        >
          {visibleDates.map((d) => {
            const dayItems = reminders.filter((r) => r.due_date === d);
            const isSelected = d === selectedDate;
            return (
              <button
                key={d}
                type="button"
                onClick={() => setSelectedDate(d)}
                className={`p-3 rounded-xl border border-[#4A90E2] text-left cursor-pointer min-h-[76px] flex flex-col justify-between ${
                  isSelected
                    ? 'bg-[#4A90E2] text-[#FFFFFF]'
                    : 'bg-[#FFFFFF] text-[#000000]'
                }`}
              >
                <span className="text-xs font-mono font-bold">{d.slice(5)}</span>
                <span className="text-xs font-mono">
                  {dayItems.length}{' '}
                  {language === 'bn' ? 'টি' : 'items'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Selected Date Reminders (Click to Edit / Complete / Delete) */}
        <div className="pt-4 border-t border-[#4A90E2] space-y-3">
          <h3 className="text-sm font-bold text-[#000000] font-mono">
            {selectedDate} ({selectedDayReminders.length})
          </h3>
          {selectedDayReminders.length === 0 ? (
            <p className="text-sm text-[#000000]">
              {language === 'bn'
                ? 'এই তারিখে কোনো রিমাইন্ডার নেই।'
                : 'No reminders scheduled for this date.'}
            </p>
          ) : (
            <ul className="divide-y divide-[#4A90E2]">
              {selectedDayReminders.map((r) => (
                <li
                  key={r.id}
                  className="py-2.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <button
                    type="button"
                    onClick={() => onEditReminder(r)}
                    className="text-left flex-1 min-w-0 cursor-pointer"
                  >
                    <div className="text-sm font-semibold text-[#000000] truncate">
                      {r.title}
                    </div>
                    <div className="text-xs font-mono text-[#000000]">
                      {r.due_time} · {r.category_name} · {r.status}
                    </div>
                  </button>
                  <div className="flex items-center gap-2">
                    {r.status !== 'completed' && (
                      <button
                        type="button"
                        onClick={() => onCompleteReminder(r.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#4A90E2] text-[#FFFFFF] text-xs font-semibold cursor-pointer"
                      >
                        {t.complete}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onEditReminder(r)}
                      className="px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer"
                    >
                      {t.edit}
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteReminder(r.id)}
                      aria-label={`${t.delete} ${r.title}`}
                      className="p-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>

      {/* Habit & Routine Tracker */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <h2 className="text-lg font-bold text-[#000000]">
          {t.habitTracker}
        </h2>

        <form
          onSubmit={handleAddHabit}
          className="grid grid-cols-1 sm:grid-cols-4 gap-3"
        >
          <input
            type="text"
            required
            aria-label={t.addHabit}
            placeholder={
              language === 'bn'
                ? 'দৈনিক বা সাপ্তাহিক রুটিন লিখুন...'
                : 'Enter daily/weekly/monthly routine...'
            }
            value={habitTitle}
            onChange={(e) => setHabitTitle(e.target.value)}
            className="sm:col-span-2 px-3.5 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              aria-label="Habit frequency"
              value={habitFreq}
              onChange={(e) => setHabitFreq(e.target.value as HabitFrequency)}
              className="px-2.5 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs"
            >
              <option value="daily">{t.dailyView}</option>
              <option value="weekly">{t.weeklyView}</option>
              <option value="monthly">{t.monthlyView}</option>
            </select>
            <input
              type="time"
              aria-label="Habit target time"
              value={habitTime}
              onChange={(e) => setHabitTime(e.target.value)}
              className="px-2.5 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
            />
          </div>
          <button
            type="submit"
            disabled={addingHabit}
            className="flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer disabled:opacity-60"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>{t.addHabit}</span>
          </button>
        </form>

        {habits.length === 0 ? (
          <p className="text-sm text-[#000000]">
            {language === 'bn'
              ? 'এখনো কোনো অভ্যাস বা রুটিন যোগ করা হয়নি।'
              : 'No routines added yet.'}
          </p>
        ) : (
          <ul className="divide-y divide-[#4A90E2]">
            {habits.map((h) => {
              const done = habitLogs.some(
                (hl) =>
                  hl.habit_id === h.id &&
                  hl.log_date === selectedDate &&
                  hl.completed
              );
              return (
                <li
                  key={h.id}
                  className="py-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-[#000000]">
                      {h.title}
                    </div>
                    <div className="text-xs font-mono text-[#000000]">
                      {h.frequency} {h.target_time ? `· ${h.target_time}` : ''}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() =>
                        onToggleHabit({
                          habitId: h.id,
                          log_date: selectedDate,
                          completed: !done,
                        })
                      }
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-[#4A90E2] text-xs font-semibold cursor-pointer ${
                        done
                          ? 'bg-[#4A90E2] text-[#FFFFFF]'
                          : 'bg-[#FFFFFF] text-[#000000]'
                      }`}
                    >
                      <Check className="w-3.5 h-3.5" aria-hidden="true" />
                      <span>{done ? t.completed : t.pending}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteHabit(h.id)}
                      aria-label={`${t.delete} ${h.title}`}
                      className="p-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
};

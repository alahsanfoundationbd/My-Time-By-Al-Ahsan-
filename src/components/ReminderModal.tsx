import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type {
  Category,
  LanguageCode,
  PriorityLevel,
  RecoveryPolicy,
  Reminder,
  RepeatType,
  RepeatUnit,
  SoundPreference,
} from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';
import { getTodayDateInTimezone } from '../utils/timezone';

interface ReminderModalProps {
  isOpen: boolean;
  initialReminder: Reminder | null;
  categories: Category[];
  defaultTimezone: string;
  defaultAdvanceMinutes: number;
  defaultPriority: PriorityLevel;
  defaultSound: SoundPreference;
  language: LanguageCode;
  onClose: () => void;
  onSave: (payload: {
    id?: string;
    title: string;
    description: string;
    notes?: string;
    due_date: string;
    due_time: string;
    timezone: string;
    category_name: string;
    priority: PriorityLevel;
    repeat_type: RepeatType;
    repeat_interval: number;
    repeat_unit: RepeatUnit;
    repeat_weekdays: number[];
    advance_minutes: number[];
    sound_preference: SoundPreference;
    is_enabled: boolean;
    recovery_policy: RecoveryPolicy;
  }) => Promise<void>;
}

const PRESET_ADVANCES = [0, 5, 10, 15, 30, 60, 1440];
const WEEKDAY_LABELS_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const WEEKDAY_LABELS_BN = ['রবি', 'সোম', 'মঙ্গল', 'বুধ', 'বৃহ', 'শুক্র', 'শনি'];

export const ReminderModal: React.FC<ReminderModalProps> = ({
  isOpen,
  initialReminder,
  categories,
  defaultTimezone,
  defaultAdvanceMinutes,
  defaultPriority,
  defaultSound,
  language,
  onClose,
  onSave,
}) => {
  const t = TRANSLATIONS[language];
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [notes, setNotes] = useState('');
  const [dueDate, setDueDate] = useState(getTodayDateInTimezone(defaultTimezone));
  const [dueTime, setDueTime] = useState('09:00');
  const [categoryName, setCategoryName] = useState('General');
  const [priority, setPriority] = useState<PriorityLevel>(defaultPriority);
  const [repeatType, setRepeatType] = useState<RepeatType>('none');
  const [repeatInterval, setRepeatInterval] = useState(1);
  const [repeatUnit, setRepeatUnit] = useState<RepeatUnit>('days');
  const [repeatWeekdays, setRepeatWeekdays] = useState<number[]>([]);
  const [advanceMinutes, setAdvanceMinutes] = useState<number[]>([
    0,
    defaultAdvanceMinutes,
  ]);
  const [customAdvanceInput, setCustomAdvanceInput] = useState('');
  const [soundPreference, setSoundPreference] =
    useState<SoundPreference>(defaultSound);
  const [isEnabled, setIsEnabled] = useState(true);
  const [recoveryPolicy, setRecoveryPolicy] =
    useState<RecoveryPolicy>('skip_if_stale');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setError(null);
    if (initialReminder) {
      setTitle(initialReminder.title);
      setDescription(initialReminder.description);
      setNotes(initialReminder.notes || '');
      setDueDate(initialReminder.due_date);
      setDueTime(initialReminder.due_time.slice(0, 5));
      setCategoryName(initialReminder.category_name);
      setPriority(initialReminder.priority);
      setRepeatType(initialReminder.repeat_type);
      setRepeatInterval(initialReminder.repeat_interval);
      setRepeatUnit(initialReminder.repeat_unit);
      setRepeatWeekdays(initialReminder.repeat_weekdays || []);
      setAdvanceMinutes(
        initialReminder.advance_minutes?.length
          ? initialReminder.advance_minutes
          : [0]
      );
      setSoundPreference(initialReminder.sound_preference);
      setIsEnabled(initialReminder.is_enabled);
      setRecoveryPolicy(initialReminder.recovery_policy);
    } else {
      setTitle('');
      setDescription('');
      setNotes('');
      setDueDate(getTodayDateInTimezone(defaultTimezone));
      setDueTime('09:00');
      setCategoryName(categories[0]?.name || 'General');
      setPriority(defaultPriority);
      setRepeatType('none');
      setRepeatInterval(1);
      setRepeatUnit('days');
      setRepeatWeekdays([]);
      setAdvanceMinutes(
        defaultAdvanceMinutes > 0 ? [0, defaultAdvanceMinutes] : [0]
      );
      setSoundPreference(defaultSound);
      setIsEnabled(true);
      setRecoveryPolicy('skip_if_stale');
    }
  }, [
    isOpen,
    initialReminder,
    defaultTimezone,
    defaultAdvanceMinutes,
    defaultPriority,
    defaultSound,
    categories,
  ]);

  if (!isOpen) return null;

  const toggleAdvance = (mins: number) => {
    setAdvanceMinutes((prev) => {
      if (prev.includes(mins)) {
        const next = prev.filter((m) => m !== mins);
        return next.length > 0 ? next : [0];
      }
      return [...prev, mins];
    });
  };

  const addCustomAdvance = () => {
    const val = Number(customAdvanceInput);
    if (!Number.isFinite(val) || val < 1 || val > 43200) return;
    if (!advanceMinutes.includes(Math.floor(val))) {
      setAdvanceMinutes((prev) => [...prev, Math.floor(val)]);
    }
    setCustomAdvanceInput('');
  };

  const toggleWeekday = (dayIdx: number) => {
    setRepeatWeekdays((prev) =>
      prev.includes(dayIdx) ? prev.filter((d) => d !== dayIdx) : [...prev, dayIdx]
    );
  };

  const formatOffsetLabel = (m: number) => {
    if (m === 0) return language === 'bn' ? 'নির্ধারিত সময়ে' : 'At due time';
    if (m === 60) return language === 'bn' ? '১ ঘন্টা আগে' : '1 hour before';
    if (m === 1440) return language === 'bn' ? '১ দিন আগে' : '1 day before';
    return language === 'bn' ? `${m} মিনিট আগে` : `${m}m before`;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!title.trim()) {
      setError(
        language === 'bn' ? 'শিরোনাম দেওয়া আবশ্যক।' : 'Title is required.'
      );
      return;
    }
    setSaving(true);
    try {
      await onSave({
        ...(initialReminder ? { id: initialReminder.id } : {}),
        title: title.trim(),
        description: description.trim(),
        // Only send notes when changed so older databases without the column keep working.
        ...(notes.trim() !== (initialReminder?.notes || '') ? { notes: notes.trim() } : {}),
        due_date: dueDate,
        due_time: dueTime,
        timezone: defaultTimezone,
        category_name: categoryName,
        priority,
        repeat_type: repeatType,
        repeat_interval: repeatInterval,
        repeat_unit: repeatUnit,
        repeat_weekdays: repeatWeekdays,
        advance_minutes: advanceMinutes,
        sound_preference: soundPreference,
        is_enabled: isEnabled,
        recovery_policy: recoveryPolicy,
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save reminder.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="reminder-modal-title"
      className="fixed inset-0 z-50 bg-[#FFFFFF]/90 flex items-center justify-center p-4 overflow-y-auto"
    >
      <div className="w-full max-w-2xl border-2 border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-6 my-8">
        <div className="flex items-center justify-between pb-4 mb-5 border-b border-[#4A90E2]">
          <h2 id="reminder-modal-title" className="text-xl font-bold text-[#000000]">
            {initialReminder ? t.edit : t.newReminder}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t.cancel}
            className="p-2 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div
            role="alert"
            className="mb-4 p-3 rounded-xl border-2 border-[#4A90E2] text-sm font-medium text-[#000000]"
          >
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="rem-title"
              className="block text-sm font-semibold text-[#000000] mb-1"
            >
              {t.title}
            </label>
            <input
              id="rem-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="rem-desc"
              className="block text-sm font-semibold text-[#000000] mb-1"
            >
              {t.description}
            </label>
            <textarea
              id="rem-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
            />
          </div>

          <div>
            <label htmlFor="rem-notes" className="block text-sm font-semibold text-[#000000] mb-1">
              {language === 'bn' ? 'নোট (ঐচ্ছিক)' : 'Notes (optional)'}
            </label>
            <textarea
              id="rem-notes"
              rows={2}
              maxLength={4000}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="rem-date"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.date} ({defaultTimezone})
              </label>
              <input
                id="rem-date"
                type="date"
                required
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm font-mono"
              />
            </div>
            <div>
              <label
                htmlFor="rem-time"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.time}
              </label>
              <input
                id="rem-time"
                type="time"
                required
                value={dueTime}
                onChange={(e) => setDueTime(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm font-mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div>
              <label
                htmlFor="rem-category"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.category}
              </label>
              <select
                id="rem-category"
                value={categoryName}
                onChange={(e) => setCategoryName(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.name}>
                    {language === 'bn' && c.name_bn ? c.name_bn : c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="rem-priority"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.priority}
              </label>
              <select
                id="rem-priority"
                value={priority}
                onChange={(e) => setPriority(e.target.value as PriorityLevel)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              >
                <option value="low">{language === 'bn' ? 'সাধারণ' : 'Low'}</option>
                <option value="medium">{language === 'bn' ? 'মাঝারি' : 'Medium'}</option>
                <option value="high">{language === 'bn' ? 'উচ্চ' : 'High'}</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="rem-repeat"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.repeat}
              </label>
              <select
                id="rem-repeat"
                value={repeatType}
                onChange={(e) => setRepeatType(e.target.value as RepeatType)}
                className="w-full px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              >
                <option value="none">{language === 'bn' ? 'একবার' : 'One Time'}</option>
                <option value="daily">{language === 'bn' ? 'প্রতিদিন' : 'Every Day'}</option>
                <option value="weekly">{language === 'bn' ? 'প্রতি সপ্তাহ' : 'Every Week'}</option>
                <option value="monthly">{language === 'bn' ? 'প্রতি মাস' : 'Every Month'}</option>
                <option value="yearly">{language === 'bn' ? 'প্রতি বছর' : 'Every Year'}</option>
                <option value="custom">{language === 'bn' ? 'কাস্টম' : 'Custom Repeat'}</option>
              </select>
            </div>
          </div>

          {repeatType === 'custom' && (
            <div className="p-4 rounded-xl border border-[#4A90E2] space-y-3">
              <div className="flex flex-wrap items-center gap-3">
                <label className="text-xs font-semibold text-[#000000]">
                  {language === 'bn' ? 'প্রতি' : 'Every'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={repeatInterval}
                  onChange={(e) => setRepeatInterval(Math.max(1, Number(e.target.value)))}
                  aria-label="Repeat interval"
                  className="w-20 px-2.5 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm font-mono"
                />
                <select
                  value={repeatUnit}
                  onChange={(e) => setRepeatUnit(e.target.value as RepeatUnit)}
                  aria-label="Repeat unit"
                  className="px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
                >
                  <option value="days">{language === 'bn' ? 'দিন' : 'Days'}</option>
                  <option value="weeks">{language === 'bn' ? 'সপ্তাহ' : 'Weeks'}</option>
                  <option value="months">{language === 'bn' ? 'মাস' : 'Months'}</option>
                  <option value="years">{language === 'bn' ? 'বছর' : 'Years'}</option>
                </select>
              </div>
              {repeatUnit === 'weeks' && (
                <div className="flex flex-wrap gap-1.5">
                  {(language === 'bn' ? WEEKDAY_LABELS_BN : WEEKDAY_LABELS_EN).map(
                    (lbl, idx) => {
                      const active = repeatWeekdays.includes(idx);
                      return (
                        <button
                          key={lbl}
                          type="button"
                          onClick={() => toggleWeekday(idx)}
                          className={`px-2.5 py-1 rounded-lg border border-[#4A90E2] text-xs font-semibold cursor-pointer ${
                            active
                              ? 'bg-[#4A90E2] text-[#FFFFFF]'
                              : 'bg-[#FFFFFF] text-[#000000]'
                          }`}
                        >
                          {lbl}
                        </button>
                      );
                    }
                  )}
                </div>
              )}
            </div>
          )}

          <div>
            <span className="block text-sm font-semibold text-[#000000] mb-2">
              {t.advanceReminder}
            </span>
            <div className="flex flex-wrap gap-2 mb-2">
              {Array.from(new Set([...PRESET_ADVANCES, ...advanceMinutes]))
                .sort((a, b) => a - b)
                .map((m) => {
                  const selected = advanceMinutes.includes(m);
                  return (
                    <button
                      key={m}
                      type="button"
                      onClick={() => toggleAdvance(m)}
                      className={`px-3 py-1.5 rounded-lg border border-[#4A90E2] text-xs font-medium cursor-pointer ${
                        selected
                          ? 'bg-[#4A90E2] text-[#FFFFFF]'
                          : 'bg-[#FFFFFF] text-[#000000]'
                      }`}
                    >
                      {formatOffsetLabel(m)}
                    </button>
                  );
                })}
            </div>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min={1}
                max={43200}
                placeholder={language === 'bn' ? 'কাস্টম মিনিট' : 'Custom minutes'}
                value={customAdvanceInput}
                onChange={(e) => setCustomAdvanceInput(e.target.value)}
                className="w-40 px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-mono"
              />
              <button
                type="button"
                onClick={addCustomAdvance}
                className="px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#4A90E2] text-xs font-semibold cursor-pointer"
              >
                + {language === 'bn' ? 'যোগ' : 'Add'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="rem-sound"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.soundPreference}
              </label>
              <select
                id="rem-sound"
                value={soundPreference}
                onChange={(e) =>
                  setSoundPreference(e.target.value as SoundPreference)
                }
                className="w-full px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              >
                <option value="default">Default System Sound</option>
                <option value="chime">Chime (Web Audio when foregrounded)</option>
                <option value="bell">Bell (Web Audio when foregrounded)</option>
                <option value="silent">Silent</option>
              </select>
            </div>

            <div>
              <label
                htmlFor="rem-recovery"
                className="block text-sm font-semibold text-[#000000] mb-1"
              >
                {t.recoveryPolicy}
              </label>
              <select
                id="rem-recovery"
                value={recoveryPolicy}
                onChange={(e) =>
                  setRecoveryPolicy(e.target.value as RecoveryPolicy)
                }
                className="w-full px-3 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              >
                <option value="skip_if_stale">
                  {language === 'bn' ? 'পুরোনো হলে বাদ দিন (১৫ মি.)' : 'Skip if stale (>15m)'}
                </option>
                <option value="send_within_window">
                  {language === 'bn' ? '২ ঘন্টার মধ্যে হলে পাঠান' : 'Deliver within 2h window'}
                </option>
                <option value="reschedule_next">
                  {language === 'bn' ? 'পরবর্তী সময়ে সরিয়ে দিন' : 'Reschedule to next occurrence'}
                </option>
              </select>
            </div>
          </div>

          <div className="flex items-center justify-between pt-2">
            <label className="flex items-center gap-2 text-sm font-medium text-[#000000] cursor-pointer">
              <input
                type="checkbox"
                checked={isEnabled}
                onChange={(e) => setIsEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#4A90E2]"
              />
              <span>{isEnabled ? t.active : t.inactive}</span>
            </label>

            <div className="flex items-center gap-3">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm font-semibold cursor-pointer"
              >
                {t.cancel}
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer disabled:opacity-60"
              >
                {saving ? '...' : t.save}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};

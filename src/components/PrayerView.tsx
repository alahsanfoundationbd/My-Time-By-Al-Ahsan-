import React, { useEffect, useState } from 'react';
import { CheckCircle2, Moon, Save } from 'lucide-react';
import type {
  LanguageCode,
  PrayerName,
  PrayerSettings,
  PrayerTimeLog,
} from '../types/mytime';
import { TRANSLATIONS, formatPrayerLabel } from '../i18n/translations';
import { getTodayDateInTimezone } from '../utils/timezone';

interface PrayerViewProps {
  prayerSettings: PrayerSettings | null;
  prayerLogs: PrayerTimeLog[];
  timezone: string;
  language: LanguageCode;
  onSaveSettings: (payload: Omit<PrayerSettings, 'id' | 'owner_id' | 'created_at' | 'updated_at'>) => Promise<void>;
  onTogglePrayer: (payload: {
    prayer_date: string;
    prayer_name: PrayerName;
    completed: boolean;
  }) => Promise<void>;
}

const PRAYERS: PrayerName[] = ['Fajr', 'Dhuhr', 'Asr', 'Maghrib', 'Isha'];

export const PrayerView: React.FC<PrayerViewProps> = ({
  prayerSettings,
  prayerLogs,
  timezone,
  language,
  onSaveSettings,
  onTogglePrayer,
}) => {
  const t = TRANSLATIONS[language];
  const today = getTodayDateInTimezone(timezone);

  const [form, setForm] = useState({
    fajr_time: '05:05',
    fajr_jamaat: '05:25',
    dhuhr_time: '12:05',
    dhuhr_jamaat: '12:30',
    asr_time: '15:35',
    asr_jamaat: '16:00',
    maghrib_time: '17:20',
    maghrib_jamaat: '17:30',
    isha_time: '18:45',
    isha_jamaat: '19:15',
    fajr_enabled: true,
    dhuhr_enabled: true,
    asr_enabled: true,
    maghrib_enabled: true,
    isha_enabled: true,
    advance_minutes: 10,
  });
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    if (!prayerSettings) return;
    setForm({
      fajr_time: prayerSettings.fajr_time.slice(0, 5),
      fajr_jamaat: prayerSettings.fajr_jamaat.slice(0, 5),
      dhuhr_time: prayerSettings.dhuhr_time.slice(0, 5),
      dhuhr_jamaat: prayerSettings.dhuhr_jamaat.slice(0, 5),
      asr_time: prayerSettings.asr_time.slice(0, 5),
      asr_jamaat: prayerSettings.asr_jamaat.slice(0, 5),
      maghrib_time: prayerSettings.maghrib_time.slice(0, 5),
      maghrib_jamaat: prayerSettings.maghrib_jamaat.slice(0, 5),
      isha_time: prayerSettings.isha_time.slice(0, 5),
      isha_jamaat: prayerSettings.isha_jamaat.slice(0, 5),
      fajr_enabled: prayerSettings.fajr_enabled,
      dhuhr_enabled: prayerSettings.dhuhr_enabled,
      asr_enabled: prayerSettings.asr_enabled,
      maghrib_enabled: prayerSettings.maghrib_enabled,
      isha_enabled: prayerSettings.isha_enabled,
      advance_minutes: prayerSettings.advance_minutes,
    });
  }, [prayerSettings]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      await onSaveSettings(form);
      setFeedback(
        language === 'bn'
          ? 'নামাজের সময় ও নোটিফিকেশন সিডিউল সংরক্ষিত হয়েছে।'
          : 'Prayer times and notification schedules saved.'
      );
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const todayLogs = PRAYERS.map((name) => {
    const existing = prayerLogs.find(
      (pt) => pt.prayer_date === today && pt.prayer_name === name
    );
    return {
      name,
      completed: Boolean(existing?.completed),
      azan: existing?.azan_time?.slice(0, 5) || form[`${name.toLowerCase()}_time` as keyof typeof form],
      jamaat: existing?.jamaat_time?.slice(0, 5) || form[`${name.toLowerCase()}_jamaat` as keyof typeof form],
    };
  });

  const historyLogs = prayerLogs.filter((l) => l.completed).slice(0, 20);

  return (
    <div className="space-y-6">
      {/* Today's Daily Prayer Schedule & Checkoff */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-[#000000] flex items-center gap-2">
            <Moon className="w-5 h-5 text-[#4A90E2]" aria-hidden="true" />
            <span>
              {t.todayPrayers} ({today})
            </span>
          </h2>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          {todayLogs.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() =>
                onTogglePrayer({
                  prayer_date: today,
                  prayer_name: p.name,
                  completed: !p.completed,
                })
              }
              className={`p-4 rounded-xl border border-[#4A90E2] text-left cursor-pointer transition-colors ${
                p.completed
                  ? 'bg-[#4A90E2] text-[#FFFFFF]'
                  : 'bg-[#FFFFFF] text-[#000000]'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-base font-bold">
                  {formatPrayerLabel(p.name, language)}
                </span>
                <CheckCircle2
                  className={`w-4 h-4 ${
                    p.completed ? 'text-[#FFFFFF]' : 'text-[#4A90E2]'
                  }`}
                  aria-hidden="true"
                />
              </div>
              <div className="text-xs font-mono mt-2">
                {t.azanTime}: {String(p.azan)}
              </div>
              <div className="text-xs font-mono">
                {t.jamaatTime}: {String(p.jamaat)}
              </div>
              <div className="text-xs font-semibold mt-2">
                {p.completed ? t.completed : t.pending}
              </div>
            </button>
          ))}
        </div>
      </section>

      {/* Manual Prayer Time & Jamaat Settings */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5">
        <h2 className="text-lg font-bold text-[#000000] mb-4">
          {t.prayerSettings}
        </h2>

        {feedback && (
          <div
            role="status"
            className="mb-4 p-3 rounded-xl border border-[#4A90E2] text-sm font-medium text-[#000000]"
          >
            {feedback}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-[#4A90E2] text-left">
                  <th className="py-2 pr-4 font-bold text-[#000000]">
                    {language === 'bn' ? 'নামাজ' : 'Prayer'}
                  </th>
                  <th className="py-2 pr-4 font-bold text-[#000000]">
                    {t.azanTime}
                  </th>
                  <th className="py-2 pr-4 font-bold text-[#000000]">
                    {t.jamaatTime}
                  </th>
                  <th className="py-2 font-bold text-[#000000]">
                    {language === 'bn' ? 'রিমাইন্ডার চালু' : 'Reminder'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#4A90E2]">
                {PRAYERS.map((name) => {
                  const key = name.toLowerCase();
                  const timeKey = `${key}_time` as keyof typeof form;
                  const jamaatKey = `${key}_jamaat` as keyof typeof form;
                  const enabledKey = `${key}_enabled` as keyof typeof form;
                  return (
                    <tr key={name}>
                      <td className="py-3 pr-4 font-semibold text-[#000000]">
                        {formatPrayerLabel(name, language)}
                      </td>
                      <td className="py-3 pr-4">
                        <input
                          type="time"
                          aria-label={`${name} Azan time`}
                          value={String(form[timeKey])}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, [timeKey]: e.target.value }))
                          }
                          className="px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] font-mono text-xs"
                        />
                      </td>
                      <td className="py-3 pr-4">
                        <input
                          type="time"
                          aria-label={`${name} Jamaat time`}
                          value={String(form[jamaatKey])}
                          onChange={(e) =>
                            setForm((prev) => ({ ...prev, [jamaatKey]: e.target.value }))
                          }
                          className="px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] font-mono text-xs"
                        />
                      </td>
                      <td className="py-3">
                        <input
                          type="checkbox"
                          aria-label={`${name} reminder enabled`}
                          checked={Boolean(form[enabledKey])}
                          onChange={(e) =>
                            setForm((prev) => ({
                              ...prev,
                              [enabledKey]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 accent-[#4A90E2]"
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-4 pt-2">
            <div className="flex items-center gap-3">
              <label
                htmlFor="prayer-advance"
                className="text-sm font-semibold text-[#000000]"
              >
                {t.advanceReminder} ({language === 'bn' ? 'মিনিট' : 'minutes'}):
              </label>
              <input
                id="prayer-advance"
                type="number"
                min={0}
                max={120}
                value={form.advance_minutes}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    advance_minutes: Math.max(0, Number(e.target.value)),
                  }))
                }
                className="w-24 px-3 py-1.5 rounded-lg border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] font-mono text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer disabled:opacity-60"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? '...' : t.save}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Prayer History */}
      <section className="border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-5 space-y-3">
        <h2 className="text-base font-bold text-[#000000]">
          {t.prayerHistory}
        </h2>
        {historyLogs.length === 0 ? (
          <p className="text-sm text-[#000000]">
            {language === 'bn'
              ? 'এখনো কোনো আদায়কৃত নামাজ রেকর্ড করা হয়নি।'
              : 'No completed prayer entries logged yet.'}
          </p>
        ) : (
          <div className="divide-y divide-[#4A90E2]">
            {historyLogs.map((log) => (
              <div
                key={log.id}
                className="py-2 flex items-center justify-between text-xs font-mono text-[#000000]"
              >
                <span>
                  {log.prayer_date} · {formatPrayerLabel(log.prayer_name, language)}
                </span>
                <span className="text-[#4A90E2] font-semibold">
                  {t.completed}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

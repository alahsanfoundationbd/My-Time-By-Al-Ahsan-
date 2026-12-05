import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Moon, Save } from 'lucide-react';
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

  // Next prayer (by adhan time) and a live countdown, shown in the hero card.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);
  const nowSeconds = (() => {
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: timezone,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      }).formatToParts(new Date(nowTick));
      const get = (type: string) => Number(parts.find((x) => x.type === type)?.value || 0);
      return get('hour') * 3600 + get('minute') * 60 + get('second');
    } catch {
      const d = new Date(nowTick);
      return d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
    }
  })();
  const toSeconds = (hhmm: string) => {
    const [h, m] = String(hhmm || '00:00').split(':').map(Number);
    return (h || 0) * 3600 + (m || 0) * 60;
  };
  const upcomingToday = todayLogs.find((p) => toSeconds(String(p.azan)) > nowSeconds);
  const nextPrayer = upcomingToday || todayLogs[0];
  const isTomorrow = !upcomingToday;
  const secondsLeft = isTomorrow
    ? 86400 - nowSeconds + toSeconds(String(nextPrayer.azan))
    : toSeconds(String(nextPrayer.azan)) - nowSeconds;
  const pad = (n: number) => String(Math.max(0, n)).padStart(2, '0');
  const countdown = `${pad(Math.floor(secondsLeft / 3600))} : ${pad(Math.floor((secondsLeft % 3600) / 60))} : ${pad(secondsLeft % 60)}`;
  const completedToday = todayLogs.filter((p) => p.completed).length;
  const bn = language === 'bn';

  return (
    <div className="space-y-6">
      {/* Next prayer hero, the portal's gradient card */}
      <section className="mt-hero relative overflow-hidden rounded-3xl p-6 text-white shadow-lg sm:p-8" aria-live="polite">
        <div aria-hidden="true" className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" />
        <div className="relative flex flex-wrap justify-between gap-6">
          <div>
            <p className="text-sm opacity-90">{bn ? 'পরবর্তী নামাজ' : 'Next prayer'}</p>
            <p className="mt-1 text-4xl font-bold sm:text-5xl">{formatPrayerLabel(nextPrayer.name, language)}</p>
            <p className="mt-2 text-lg opacity-95">
              {t.azanTime}: {String(nextPrayer.azan)}
              {isTomorrow && <span className="ml-2 text-sm opacity-80">({bn ? 'আগামীকাল' : 'tomorrow'})</span>}
            </p>
            <p className="mt-4 font-mono text-3xl font-semibold tracking-wide tabular-nums sm:text-4xl">
              {countdown} <span className="ml-2 text-base font-normal opacity-80">{bn ? 'বাকি' : 'left'}</span>
            </p>
          </div>
          <div className="space-y-2 text-sm sm:text-right">
            <p className="flex items-center gap-2 sm:justify-end">
              <Clock className="h-4 w-4 text-blue-100" aria-hidden="true" />
              {t.jamaatTime}: {String(nextPrayer.jamaat)}
            </p>
            <p className="flex items-center gap-2 sm:justify-end">
              <Moon className="h-4 w-4 text-blue-100" aria-hidden="true" />
              {today} · {timezone}
            </p>
            <p className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 font-semibold">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {completedToday} / {todayLogs.length} {bn ? 'আদায় হয়েছে' : 'prayed today'}
            </p>
          </div>
        </div>
      </section>

      {/* Today's Daily Prayer Schedule & Checkoff */}
      <section className="border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <Moon className="w-5 h-5 text-primary" aria-hidden="true" />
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
              className={`p-4 rounded-2xl border text-left cursor-pointer transition hover:shadow-md ${
                p.completed
                  ? 'border-primary bg-primary text-white shadow-sm'
                  : !isTomorrow && p.name === nextPrayer.name
                  ? 'border-primary bg-blue-50/90 text-primary ring-2 ring-primary/30'
                  : 'border-gray-200 bg-white text-gray-800'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-base font-bold">
                  {formatPrayerLabel(p.name, language)}
                </span>
                <CheckCircle2
                  className={`w-4 h-4 ${
                    p.completed ? 'text-white' : 'text-primary'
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
      <section className="border border-gray-200 rounded-2xl bg-white p-5 shadow-sm">
        <h2 className="text-lg font-bold text-gray-800 mb-4">
          {t.prayerSettings}
        </h2>

        {feedback && (
          <div
            role="status"
            className="mb-4 p-3 rounded-xl border border-gray-300 text-sm font-medium text-gray-800"
          >
            {feedback}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="border-b border-gray-100 text-left">
                  <th className="py-2 pr-4 font-bold text-gray-800">
                    {language === 'bn' ? 'নামাজ' : 'Prayer'}
                  </th>
                  <th className="py-2 pr-4 font-bold text-gray-800">
                    {t.azanTime}
                  </th>
                  <th className="py-2 pr-4 font-bold text-gray-800">
                    {t.jamaatTime}
                  </th>
                  <th className="py-2 font-bold text-gray-800">
                    {language === 'bn' ? 'রিমাইন্ডার চালু' : 'Reminder'}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {PRAYERS.map((name) => {
                  const key = name.toLowerCase();
                  const timeKey = `${key}_time` as keyof typeof form;
                  const jamaatKey = `${key}_jamaat` as keyof typeof form;
                  const enabledKey = `${key}_enabled` as keyof typeof form;
                  return (
                    <tr key={name}>
                      <td className="py-3 pr-4 font-semibold text-gray-800">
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
                          className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-800 font-mono text-xs"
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
                          className="px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-800 font-mono text-xs"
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
                className="text-sm font-semibold text-gray-800"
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
                className="w-24 px-3 py-1.5 rounded-lg border border-gray-300 bg-white text-gray-800 font-mono text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={saving}
              className="flex items-center gap-2 px-5 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-60 transition hover:opacity-90"
            >
              <Save className="w-4 h-4" aria-hidden="true" />
              <span>{saving ? '...' : t.save}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Prayer History */}
      <section className="border border-gray-200 rounded-2xl bg-white p-5 space-y-3 shadow-sm">
        <h2 className="text-base font-bold text-gray-800">
          {t.prayerHistory}
        </h2>
        {historyLogs.length === 0 ? (
          <p className="text-sm text-gray-800">
            {language === 'bn'
              ? 'এখনো কোনো আদায়কৃত নামাজ রেকর্ড করা হয়নি।'
              : 'No completed prayer entries logged yet.'}
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {historyLogs.map((log) => (
              <div
                key={log.id}
                className="py-2 flex items-center justify-between text-xs font-mono text-gray-800"
              >
                <span>
                  {log.prayer_date} · {formatPrayerLabel(log.prayer_name, language)}
                </span>
                <span className="text-primary font-semibold">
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

import React, { useEffect, useState } from 'react';
import {
  Download,
  LogOut,
  Save,
  Shield,
  Smartphone,
  Upload,
} from 'lucide-react';
import type {
  AppSettings,
  LanguageCode,
  PriorityLevel,
  Profile,
  SoundPreference,
  SystemCapabilities,
} from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';
import { validateBackupJson } from '../utils/backup';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface SettingsViewProps {
  profile: Profile;
  appSettings: AppSettings;
  capabilities: SystemCapabilities;
  language: LanguageCode;
  pushPermission: NotificationPermission | 'unsupported';
  subEndpoint: string | null;
  onUpdateProfile: (payload: {
    full_name: string;
    timezone: string;
    language: LanguageCode;
  }) => Promise<void>;
  onUpdateSettings: (payload: Partial<AppSettings>) => Promise<void>;
  onExportBackup: () => Promise<void>;
  onRestoreBackup: (rawText: string) => Promise<void>;
  onLogout: () => Promise<void>;
  canManageAdmin?: boolean;
  onOpenAdmin?: () => void;
}

const TIMEZONES = [
  'Asia/Dhaka',
  'Asia/Kolkata',
  'Asia/Riyadh',
  'Asia/Dubai',
  'Europe/London',
  'America/New_York',
  'UTC',
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  profile,
  appSettings,
  capabilities,
  language,
  pushPermission,
  subEndpoint,
  onUpdateProfile,
  onUpdateSettings,
  onExportBackup,
  onRestoreBackup,
  onLogout,
  canManageAdmin = false,
  onOpenAdmin,
}) => {
  const t = TRANSLATIONS[language];
  const { isInstallable, isInstalled, install } = usePWAInstall();

  const [fullName, setFullName] = useState(profile.full_name);
  const [timezone, setTimezone] = useState(appSettings.timezone || 'Asia/Dhaka');
  const [selectedLang, setSelectedLang] = useState<LanguageCode>(
    appSettings.language || 'bn'
  );
  const [notifEnabled, setNotifEnabled] = useState(
    appSettings.notifications_enabled
  );
  const [soundEnabled, setSoundEnabled] = useState(appSettings.sound_enabled);
  const [defaultSound, setDefaultSound] = useState<SoundPreference>(
    appSettings.default_sound
  );
  const [defaultAdvance, setDefaultAdvance] = useState(
    appSettings.default_advance_minutes
  );
  const [defaultPriority, setDefaultPriority] = useState<PriorityLevel>(
    appSettings.default_priority
  );
  const [saving, setSaving] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [backupErr, setBackupErr] = useState<string | null>(null);

  useEffect(() => {
    setFullName(profile.full_name);
    setTimezone(appSettings.timezone || 'Asia/Dhaka');
    setSelectedLang(appSettings.language || 'bn');
    setNotifEnabled(appSettings.notifications_enabled);
    setSoundEnabled(appSettings.sound_enabled);
    setDefaultSound(appSettings.default_sound);
    setDefaultAdvance(appSettings.default_advance_minutes);
    setDefaultPriority(appSettings.default_priority);
  }, [profile, appSettings]);

  const handleSaveAll = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setStatusMsg(null);
    try {
      await onUpdateProfile({
        full_name: fullName.trim() || 'Owner',
        timezone,
        language: selectedLang,
      });
      await onUpdateSettings({
        notifications_enabled: notifEnabled,
        sound_enabled: soundEnabled,
        default_sound: defaultSound,
        default_advance_minutes: defaultAdvance,
        default_priority: defaultPriority,
        timezone,
        language: selectedLang,
      });
      setStatusMsg(
        selectedLang === 'bn'
          ? 'সমস্ত সেটিংস সফলভাবে সংরক্ষিত হয়েছে।'
          : 'All settings saved successfully.'
      );
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      setSaving(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setBackupErr(null);
    setStatusMsg(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const validation = validateBackupJson(text);
      if (!validation.ok) {
        setBackupErr(validation.error);
        return;
      }
      await onRestoreBackup(text);
      setStatusMsg(
        language === 'bn'
          ? 'ব্যাকআপ থেকে ডেটা সফলভাবে পুনরুদ্ধার করা হয়েছে।'
          : 'Backup restored successfully.'
      );
    } catch (err) {
      setBackupErr(err instanceof Error ? err.message : 'Restore failed.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-6">
      <form
        onSubmit={handleSaveAll}
        className="border border-gray-200 rounded-2xl bg-white p-6 space-y-6 shadow-sm"
      >
        <h2 className="text-lg font-bold text-gray-800">
          {t.profileSettings} &amp; {t.defaultReminderSettings}
        </h2>

        {statusMsg && (
          <div
            role="status"
            className="p-3 rounded-xl border border-gray-300 text-sm font-medium text-gray-800"
          >
            {statusMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="set-name"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.fullName}
            </label>
            <input
              id="set-name"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="set-email"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.email}
            </label>
            <input
              id="set-email"
              type="email"
              disabled
              value={profile.email}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm font-mono opacity-80"
            />
          </div>

          <div>
            <label
              htmlFor="set-lang"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.languageLabel}
            </label>
            <select
              id="set-lang"
              value={selectedLang}
              onChange={(e) => setSelectedLang(e.target.value as LanguageCode)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
            >
              <option value="bn">বাংলা (Default)</option>
              <option value="en">English</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="set-tz"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.timezoneLabel}
            </label>
            <select
              id="set-tz"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm font-mono"
            >
              {TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label
              htmlFor="set-adv"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.advanceReminder} ({language === 'bn' ? 'ডিফল্ট মিনিট' : 'Default mins'})
            </label>
            <input
              id="set-adv"
              type="number"
              min={0}
              max={1440}
              value={defaultAdvance}
              onChange={(e) => setDefaultAdvance(Math.max(0, Number(e.target.value)))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm font-mono"
            />
          </div>

          <div>
            <label
              htmlFor="set-prio"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.priority}
            </label>
            <select
              id="set-prio"
              value={defaultPriority}
              onChange={(e) => setDefaultPriority(e.target.value as PriorityLevel)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
            >
              <option value="low">Low</option>
              <option value="medium">Medium</option>
              <option value="high">High</option>
            </select>
          </div>

          <div>
            <label
              htmlFor="set-sound"
              className="block text-sm font-semibold text-gray-800 mb-1"
            >
              {t.soundPreference}
            </label>
            <select
              id="set-sound"
              value={defaultSound}
              onChange={(e) => setDefaultSound(e.target.value as SoundPreference)}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
            >
              <option value="default">Default System Sound</option>
              <option value="chime">Chime</option>
              <option value="bell">Bell</option>
              <option value="silent">Silent</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap gap-6 pt-2">
          <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
            <input
              type="checkbox"
              checked={notifEnabled}
              onChange={(e) => setNotifEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#4A90E2]"
            />
            <span>
              {language === 'bn'
                ? 'সার্ভার নোটিফিকেশন ডেলিভারি চালু'
                : 'Enable server notification delivery'}
            </span>
          </label>

          <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(e) => setSoundEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#4A90E2]"
            />
            <span>
              {language === 'bn' ? 'সাউন্ড সক্রিয়' : 'Notification sound enabled'}
            </span>
          </label>
        </div>

        <div className="pt-2">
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

      {/* Data Backup & Restore */}
      <section className="border border-gray-200 rounded-2xl bg-white p-6 space-y-4 shadow-sm">
        <h2 className="text-lg font-bold text-gray-800">
          {t.exportBackup} &amp; {t.restoreBackup}
        </h2>
        <p className="text-xs text-gray-800">
          {language === 'bn'
            ? 'পুনরুদ্ধারের আগে প্রতিটি ব্যাকআপ ফাইল যাচাই করা হয়, যাতে ভুল বা অসম্পূর্ণ ডেটা বিদ্যমান তথ্য নষ্ট করতে না পারে।'
            : 'All backup JSON files are strictly schema-validated before restoring so incomplete or corrupted files cannot overwrite existing data.'}
        </p>

        {backupErr && (
          <div
            role="alert"
            className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-800"
          >
            {backupErr}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={onExportBackup}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer transition hover:opacity-90"
          >
            <Download className="w-4 h-4" aria-hidden="true" />
            <span>{t.exportBackup}</span>
          </button>

          <label className="flex items-center gap-2 px-4 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm font-semibold cursor-pointer">
            <Upload className="w-4 h-4 text-primary" aria-hidden="true" />
            <span>{t.restoreBackup}</span>
            <input
              type="file"
              accept="application/json,.json"
              onChange={handleRestoreFile}
              className="sr-only"
            />
          </label>
        </div>
      </section>

      {/* PWA Installation Guide & Security Diagnostics */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-gray-200 rounded-2xl bg-white p-6 space-y-3 shadow-sm">
          <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
            <Smartphone className="w-5 h-5 text-primary" aria-hidden="true" />
            <span>{t.pwaInstallGuide}</span>
          </h2>
          <div className="text-xs text-gray-800 space-y-2 leading-relaxed">
            <p>
              <strong>Android (Chrome / Edge):</strong> মেনু থেকে &quot;Install
              app&quot; বা &quot;Add to Home screen&quot; চাপুন। ইনস্টল হলে অ্যাপটি
              Standalone মোডে চলবে।
            </p>
            <p>
              <strong>iOS (Safari 16.4+):</strong> Share বাটনে ট্যাপ করে &quot;Add
              to Home Screen&quot; নির্বাচন করুন। হোম স্ক্রিন আইকন থেকে অ্যাপটি
              খুলে তবেই Web Push অনুমতি দিন।
            </p>
          </div>
          {!isInstalled && isInstallable && (
            <button
              type="button"
              onClick={install}
              className="px-4 py-2 rounded-xl bg-primary text-white text-xs font-semibold cursor-pointer transition hover:opacity-90"
            >
              {t.installApp}
            </button>
          )}
        </div>

        <div className="border border-gray-200 rounded-2xl bg-white p-6 space-y-3 shadow-sm">
          <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
            <Shield className="w-5 h-5 text-primary" aria-hidden="true" />
            <span>{t.securitySettings}</span>
          </h2>
          <ul className="text-xs font-mono text-gray-800 space-y-1.5">
            <li>Storage Mode: {capabilities.storageMode}</li>
            <li>
              Supabase RLS Mode:{' '}
              {capabilities.supabaseConfigured ? 'Active' : 'Local Preview Store'}
            </li>
            <li>
              VAPID Push Keys:{' '}
              {capabilities.vapidConfigured ? 'Configured' : 'Pending Secret Setup'}
            </li>
            <li>
              CRON_SECRET:{' '}
              {capabilities.cronConfigured ? 'Configured' : 'Pending Secret Setup'}
            </li>
            <li>
              Browser Push Permission: {pushPermission} (
              {subEndpoint ? 'Subscribed' : 'Not Subscribed'})
            </li>
          </ul>

          {canManageAdmin && onOpenAdmin && (
            <button
              type="button"
              onClick={onOpenAdmin}
              className="w-full px-4 py-2.5 rounded-xl bg-primary text-white text-xs font-semibold cursor-pointer transition hover:opacity-90"
            >
              {language === 'bn'
                ? 'অ্যাডমিন ওভারভিউ ম্যানেজমেন্ট খুলুন'
                : 'Open Admin Overview Management'}
            </button>
          )}

          <button
            type="button"
            onClick={onLogout}
            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-semibold cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
            <span>{t.logout}</span>
          </button>
        </div>
      </section>
    </div>
  );
};

import React, { useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Edit2,
  Eye,
  EyeOff,
  ImagePlus,
  Plus,
  Save,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type {
  LanguageCode,
  NotificationDiagnostics,
  OverviewSettings,
  OverviewSlide,
  OverviewTargetTab,
} from '../types/mytime';
import { OverviewSlider } from './OverviewSlider';

interface AdminOverviewViewProps {
  slides: OverviewSlide[];
  settings: OverviewSettings;
  diagnostics: NotificationDiagnostics | null;
  language: LanguageCode;
  canManage: boolean;
  onCreateSlide: (payload: {
    title: string;
    description: string;
    image_url: string | null;
    cta_label: string;
    cta_tab: OverviewTargetTab;
    cta_url?: string | null;
    is_enabled: boolean;
  }) => Promise<void>;
  onUpdateSlide: (
    id: string,
    payload: Partial<{
      title: string;
      description: string;
      image_url: string | null;
      cta_label: string;
      cta_tab: OverviewTargetTab;
      cta_url: string | null;
      is_enabled: boolean;
    }>
  ) => Promise<void>;
  onDeleteSlide: (id: string) => Promise<void>;
  onReorderSlides: (slideIds: string[]) => Promise<void>;
  onUpdateSettings: (payload: {
    rotation_interval_seconds: number;
    auto_play: boolean;
    show_metrics_overlay: boolean;
  }) => Promise<void>;
  onNavigate: (tab: OverviewTargetTab) => void;
}

const TARGET_TABS: Array<{ value: OverviewTargetTab; labelEn: string; labelBn: string }> = [
  { value: 'dashboard', labelEn: 'Dashboard', labelBn: 'ড্যাশবোর্ড' },
  { value: 'reminders', labelEn: 'Reminders', labelBn: 'রিমাইন্ডার' },
  { value: 'prayer', labelEn: 'Prayer Times', labelBn: 'নামাজ ও ইবাদত' },
  { value: 'calendar', labelEn: 'Calendar & Habits', labelBn: 'ক্যালেন্ডার ও অভ্যাস' },
  { value: 'notifications', labelEn: 'Notifications', labelBn: 'নোটিফিকেশন' },
  { value: 'tasks', labelEn: 'Tasks', labelBn: 'টাস্ক' },
  { value: 'analytics', labelEn: 'Reports', labelBn: 'রিপোর্ট' },
  { value: 'settings', labelEn: 'Settings', labelBn: 'সেটিংস' },
];

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
      img.onload = () => {
        const maxW = 1200;
        const maxH = 600;
        let { width, height } = img;
        const ratio = Math.min(maxW / width, maxH / height, 1);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable for image processing.'));
          return;
        }
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        resolve(dataUrl);
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

export const AdminOverviewView: React.FC<AdminOverviewViewProps> = ({
  slides,
  settings,
  diagnostics,
  language,
  canManage,
  onCreateSlide,
  onUpdateSlide,
  onDeleteSlide,
  onReorderSlides,
  onUpdateSettings,
  onNavigate,
}) => {
  const bn = language === 'bn';

  // Global slider settings state
  const [intervalSec, setIntervalSec] = useState(
    settings.rotation_interval_seconds || 3
  );
  const [autoPlay, setAutoPlay] = useState(settings.auto_play);
  const [showMetrics, setShowMetrics] = useState(settings.show_metrics_overlay);
  const [savingSettings, setSavingSettings] = useState(false);

  // Slide editor state (create or edit)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [imageUrl, setImageUrl] = useState<string>('');
  const [ctaLabel, setCtaLabel] = useState('');
  const [ctaTab, setCtaTab] = useState<OverviewTargetTab>('reminders');
  const [ctaUrl, setCtaUrl] = useState('');
  const [origCtaUrl, setOrigCtaUrl] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);
  const [savingSlide, setSavingSlide] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const previewSlide: OverviewSlide = useMemo(
    () => ({
      id: editingId || 'preview-slide',
      owner_id: settings.owner_id,
      title:
        title.trim() ||
        (bn ? 'প্রিভিউ স্লাইড শিরোনাম' : 'Live Slide Preview Title'),
      description:
        description.trim() ||
        (bn
          ? 'এখানে আপনার ওভারভিউ স্লাইডের বিবরণ ড্যাশবোর্ডে যেভাবে দেখাবে তার লাইভ প্রিভিউ দেখা যাচ্ছে।'
          : 'Live preview of how this overview slide will appear in the Dashboard Overview Slider.'),
      image_url: imageUrl.trim() || null,
      cta_label: ctaLabel.trim(),
      cta_tab: ctaTab,
      cta_url: ctaUrl.trim() || null,
      is_enabled: isEnabled,
      sort_order: 0,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }),
    [editingId, settings.owner_id, title, description, imageUrl, ctaLabel, ctaTab, isEnabled, bn]
  );

  const resetForm = () => {
    setEditingId(null);
    setTitle('');
    setDescription('');
    setImageUrl('');
    setCtaLabel('');
    setCtaTab('reminders');
    setCtaUrl('');
    setOrigCtaUrl('');
    setIsEnabled(true);
    setErrorMsg(null);
  };

  const handleStartEdit = (slide: OverviewSlide) => {
    setEditingId(slide.id);
    setTitle(slide.title);
    setDescription(slide.description);
    setImageUrl(slide.image_url || '');
    setCtaLabel(slide.cta_label || '');
    setCtaUrl(slide.cta_url || '');
    setOrigCtaUrl(slide.cta_url || '');
    setCtaTab(slide.cta_tab || 'dashboard');
    setIsEnabled(slide.is_enabled);
    setStatusMsg(null);
    setErrorMsg(null);
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setUploadingImage(true);
    try {
      const compressed = await compressImageToDataUrl(file);
      setImageUrl(compressed);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Image upload failed.');
    } finally {
      setUploadingImage(false);
      e.target.value = '';
    }
  };

  const handleSaveSlide = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    if (!title.trim()) {
      setErrorMsg(bn ? 'স্লাইডের শিরোনাম লিখুন।' : 'Slide title is required.');
      return;
    }
    setSavingSlide(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        image_url: imageUrl.trim() || null,
        cta_label: ctaLabel.trim(),
        cta_tab: ctaTab,
        // Only send the link when it changed (keeps older databases working).
        ...(ctaUrl.trim() !== origCtaUrl ? { cta_url: ctaUrl.trim() || null } : {}),
        is_enabled: isEnabled,
      };
      if (editingId) {
        await onUpdateSlide(editingId, payload);
        setStatusMsg(
          bn ? 'স্লাইড সফলভাবে আপডেট করা হয়েছে।' : 'Slide updated permanently.'
        );
      } else {
        await onCreateSlide(payload);
        setStatusMsg(
          bn ? 'নতুন স্লাইড সফলভাবে তৈরি হয়েছে।' : 'New slide created permanently.'
        );
      }
      resetForm();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save slide.');
    } finally {
      setSavingSlide(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    setStatusMsg(null);
    setSavingSettings(true);
    try {
      await onUpdateSettings({
        rotation_interval_seconds: Math.max(1, Math.min(60, Number(intervalSec) || 3)),
        auto_play: autoPlay,
        show_metrics_overlay: showMetrics,
      });
      setStatusMsg(
        bn
          ? 'ওভারভিউ স্লাইডার সেটিংস সংরক্ষিত হয়েছে।'
          : 'Overview slider settings saved permanently.'
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save settings.');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= slides.length) return;
    const ids = slides.map((s) => s.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(targetIdx, 0, moved);
    await onReorderSlides(ids);
  };

  if (!canManage) {
    return (
      <div className="border border-gray-200 rounded-2xl bg-white p-8 text-center space-y-3 shadow-sm">
        <h2 className="text-lg font-bold text-gray-800">
          {bn ? 'অ্যাডমিন অনুমোদন প্রয়োজন' : 'Administrator Access Required'}
        </h2>
        <p className="text-sm text-gray-800">
          {bn
            ? 'ওভারভিউ স্লাইড এবং সিস্টেম সেটিংস কেবল অ্যাডমিন/মালিক পরিচালনা করতে পারেন।'
            : 'Overview slides and global slider settings can only be modified by the workspace administrator.'}
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Admin System & Notification Health Summary */}
      {diagnostics && (
        <section id="admin-status" className="scroll-mt-28 border border-gray-200 rounded-2xl bg-white p-5 space-y-3 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-bold text-gray-800 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-primary" aria-hidden="true" />
              <span>
                {bn ? 'অ্যাডমিন ওভারভিউ ও সিস্টেম অবস্থা' : 'Admin Control & System Health'}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('notifications')}
              className="text-xs font-semibold text-primary cursor-pointer"
            >
              {bn ? 'নোটিফিকেশন সেন্টার দেখুন' : 'Open Notification Center'}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="border border-gray-300 rounded-xl p-3">
              <div className="text-gray-800">Storage</div>
              <div className="text-sm font-bold text-primary mt-1">
                {diagnostics.storageMode.toUpperCase()}
              </div>
            </div>
            <div className="border border-gray-300 rounded-xl p-3">
              <div className="text-gray-800">Active Push Devices</div>
              <div className="text-sm font-bold text-primary mt-1 tabular-nums">
                {diagnostics.activeSubscriptionsCount}
              </div>
            </div>
            <div className="border border-gray-300 rounded-xl p-3">
              <div className="text-gray-800">Pending Schedules</div>
              <div className="text-sm font-bold text-primary mt-1 tabular-nums">
                {diagnostics.pendingSchedulesCount}
              </div>
            </div>
            <div className="border border-gray-300 rounded-xl p-3">
              <div className="text-gray-800">Sent (24h) / Failed</div>
              <div className="text-sm font-bold text-primary mt-1 tabular-nums">
                {diagnostics.sentLast24hCount} / {diagnostics.failedSchedulesCount}
              </div>
            </div>
          </div>
        </section>
      )}

      {(statusMsg || errorMsg) && (
        <div
          role={errorMsg ? 'alert' : 'status'}
          className="border border-gray-200 rounded-2xl bg-white px-4 py-3 text-sm font-semibold text-gray-800 shadow-sm"
        >
          {errorMsg || statusMsg}
        </div>
      )}

      {/* Global Overview Slider Configuration */}
      <section id="admin-slider-settings" className="scroll-mt-28 border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
        <h2 className="text-lg font-bold text-gray-800">
          {bn ? 'ওভারভিউ স্লাইডার সেটিংস' : 'Overview Slider Settings'}
        </h2>
        <form
          onSubmit={handleSaveSettings}
          className="grid grid-cols-1 sm:grid-cols-4 gap-4 items-end"
        >
          <div>
            <label
              htmlFor="admin-rotation-sec"
              className="block text-xs font-semibold text-gray-800 mb-1.5"
            >
              {bn ? 'রোটেশন সময় (সেকেন্ড)' : 'Rotation Interval (seconds)'}
            </label>
            <input
              id="admin-rotation-sec"
              type="number"
              min={1}
              max={60}
              value={intervalSec}
              onChange={(e) => setIntervalSec(Number(e.target.value))}
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm font-mono"
            />
          </div>

          <label className="flex items-center gap-2 text-sm font-medium text-gray-800 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoPlay}
              onChange={(e) => setAutoPlay(e.target.checked)}
              className="w-4 h-4 accent-[#4A90E2]"
            />
            <span>{bn ? 'অটো রোটেশন চালু' : 'Auto-rotate slides'}</span>
          </label>

          <label className="flex items-center gap-2 text-sm font-medium text-gray-800 py-2.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showMetrics}
              onChange={(e) => setShowMetrics(e.target.checked)}
              className="w-4 h-4 accent-[#4A90E2]"
            />
            <span>{bn ? 'মেট্রিক্স সারসংক্ষেপ দেখান' : 'Show metrics summary'}</span>
          </label>

          <button
            type="submit"
            disabled={savingSettings}
            data-testid="save-overview-settings"
            className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-60 transition hover:opacity-90"
          >
            <Save className="w-4 h-4" aria-hidden="true" />
            <span>{savingSettings ? '...' : bn ? 'সেটিংস সেভ করুন' : 'Save Settings'}</span>
          </button>
        </form>
      </section>

      {/* Create / Edit Slide Form + Live Preview */}
      <section id="admin-slide-editor" className="scroll-mt-28 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <form
          onSubmit={handleSaveSlide}
          className="lg:col-span-6 border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm"
        >
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-gray-800">
              {editingId
                ? bn
                  ? 'স্লাইড সম্পাদনা করুন'
                  : 'Edit Overview Slide'
                : bn
                ? 'নতুন ওভারভিউ স্লাইড তৈরি করুন'
                : 'Create Overview Slide'}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForm}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-300 text-xs font-semibold text-gray-800 cursor-pointer"
              >
                <X className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                <span>{bn ? 'বাতিল' : 'Cancel'}</span>
              </button>
            )}
          </div>

          <div>
            <label
              htmlFor="slide-title"
              className="block text-xs font-semibold text-gray-800 mb-1"
            >
              {bn ? 'শিরোনাম *' : 'Title *'}
            </label>
            <input
              id="slide-title"
              type="text"
              required
              maxLength={160}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                bn ? 'যেমন: দৈনিক নামাজ ও কাজের লক্ষ্য' : 'e.g., Daily Focus & Goal Tracking'
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
            />
          </div>

          <div>
            <label
              htmlFor="slide-desc"
              className="block text-xs font-semibold text-gray-800 mb-1"
            >
              {bn ? 'বিবরণ' : 'Description'}
            </label>
            <textarea
              id="slide-desc"
              rows={3}
              maxLength={600}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={
                bn
                  ? 'ড্যাশবোর্ড স্লাইডারে প্রদর্শিত সংক্ষিপ্ত বিবরণ...'
                  : 'Short description shown on the dashboard overview slider...'
              }
              className="w-full px-3.5 py-2.5 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
            />
          </div>

          <div className="space-y-2">
            <label
              htmlFor="slide-image-url"
              className="block text-xs font-semibold text-gray-800"
            >
              {bn ? 'ব্যানার ছবি আপলোড বা URL' : 'Banner Image Upload or URL'}
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <label className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-semibold cursor-pointer">
                <ImagePlus className="w-4 h-4 text-primary" aria-hidden="true" />
                <span>
                  {uploadingImage
                    ? '...'
                    : bn
                    ? 'ছবি আপলোড করুন'
                    : 'Upload Banner'}
                </span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={handleImageUpload}
                  className="sr-only"
                />
              </label>

              {imageUrl && (
                <button
                  type="button"
                  onClick={() => setImageUrl('')}
                  className="px-3 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-semibold cursor-pointer"
                >
                  {bn ? 'ছবি সরান' : 'Clear Image'}
                </button>
              )}
            </div>
            <input
              id="slide-image-url"
              type="text"
              value={imageUrl.startsWith('data:image/') ? '[Uploaded Image]' : imageUrl}
              onChange={(e) => {
                if (!e.target.value.startsWith('[Uploaded')) {
                  setImageUrl(e.target.value);
                }
              }}
              placeholder="https://example.com/banner.jpg"
              className="w-full px-3.5 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-mono"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="slide-cta-label"
                className="block text-xs font-semibold text-gray-800 mb-1"
              >
                {bn ? 'বাটন টেক্সট (ঐচ্ছিক)' : 'Action Button Label'}
              </label>
              <input
                id="slide-cta-label"
                type="text"
                maxLength={60}
                value={ctaLabel}
                onChange={(e) => setCtaLabel(e.target.value)}
                placeholder={bn ? 'যেমন: রিমাইন্ডার দেখুন' : 'e.g., Open Reminders'}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="slide-cta-tab"
                className="block text-xs font-semibold text-gray-800 mb-1"
              >
                {bn ? 'লক্ষ্য পাতা' : 'Target Section'}
              </label>
              <select
                id="slide-cta-tab"
                value={ctaTab}
                onChange={(e) => setCtaTab(e.target.value as OverviewTargetTab)}
                className="w-full px-3.5 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
              >
                {TARGET_TABS.map((t) => (
                  <option key={t.value} value={t.value}>
                    {bn ? t.labelBn : t.labelEn}
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-2">
              <label htmlFor="slide-cta-url" className="block text-xs font-semibold text-gray-800 mb-1">
                {bn ? 'বাটনের লিংক (ঐচ্ছিক, https:// বা / দিয়ে শুরু)' : 'Button link (optional, https:// or /path)'}
              </label>
              <input
                id="slide-cta-url"
                type="text"
                maxLength={500}
                value={ctaUrl}
                onChange={(e) => setCtaUrl(e.target.value)}
                placeholder="https://..."
                className="w-full px-3.5 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm"
              />
              <p className="text-[11px] text-gray-800 mt-1">
                {bn ? 'লিংক দিলে বাটনটি লক্ষ্য পাতার বদলে এই লিংকে যাবে।' : 'If set, the button opens this link instead of the target section.'}
              </p>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm font-medium text-gray-800 cursor-pointer">
            <input
              type="checkbox"
              checked={isEnabled}
              onChange={(e) => setIsEnabled(e.target.checked)}
              className="w-4 h-4 accent-[#4A90E2]"
            />
            <span>{bn ? 'ড্যাশবোর্ডে সক্রিয় রাখুন' : 'Enable on Dashboard Slider'}</span>
          </label>

          <button
            type="submit"
            disabled={savingSlide}
            data-testid="submit-overview-slide"
            className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer disabled:opacity-60 transition hover:opacity-90"
          >
            <Plus className="w-4 h-4" aria-hidden="true" />
            <span>
              {savingSlide
                ? '...'
                : editingId
                ? bn
                  ? 'পরিবর্তন সেভ করুন'
                  : 'Update Slide'
                : bn
                ? 'স্লাইড যোগ করুন'
                : 'Create Slide'}
            </span>
          </button>
        </form>

        {/* Live Interactive Slide Preview */}
        <div className="lg:col-span-6 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-gray-800">
              {bn ? 'লাইভ স্লাইড প্রিভিউ' : 'Live Slide Preview'}
            </h2>
            <span className="text-xs font-mono text-primary">
              {intervalSec}s · {autoPlay ? 'Auto' : 'Manual'}
            </span>
          </div>
          <OverviewSlider
            slides={[previewSlide]}
            settings={{
              ...settings,
              rotation_interval_seconds: intervalSec,
              auto_play: autoPlay,
              show_metrics_overlay: showMetrics,
            }}
            language={language}
            previewMode
          />
          <p className="text-xs text-gray-800">
            {bn
              ? 'উপরের কার্ডটি হুবহু ড্যাশবোর্ড ওভারভিউ স্লাইডারের মতো প্রদর্শিত হবে। সংরক্ষণ করার আগে শিরোনাম, বিবরণ এবং ছবি যাচাই করুন।'
              : 'This live preview matches the exact Dashboard Overview Slider height and layout with zero layout shifting.'}
          </p>
        </div>
      </section>

      {/* Managed Slides List (Reorder, Toggle, Edit, Delete) */}
      <section id="admin-slides" className="scroll-mt-28 border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-bold text-gray-800">
            {bn ? 'সংরক্ষিত ওভারভিউ স্লাইড তালিকা' : 'Saved Overview Slides'} ({slides.length})
          </h2>
        </div>

        {slides.length === 0 ? (
          <p className="text-sm text-gray-800 py-6 text-center">
            {bn
              ? 'এখনো কোনো স্লাইড তৈরি করা হয়নি। উপরের ফর্ম থেকে প্রথম স্লাইড তৈরি করুন।'
              : 'No slides configured yet. Use the form above to add your first overview slide.'}
          </p>
        ) : (
          <div className="divide-y divide-gray-100">
            {slides.map((slide, idx) => (
              <div
                key={slide.id}
                data-testid={`admin-slide-row-${idx}`}
                className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div className="flex items-start gap-3 min-w-0 flex-1">
                  {slide.image_url ? (
                    <img
                      src={slide.image_url}
                      alt={slide.title}
                      className="w-16 h-12 rounded-xl border border-gray-200 object-cover shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-12 rounded-xl border border-gray-200 bg-primary/10 flex items-center justify-center text-xs font-mono font-bold text-primary shrink-0">
                      #{idx + 1}
                    </div>
                  )}

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="text-sm font-bold text-gray-800 truncate">
                      {slide.title}
                    </div>
                    {slide.description && (
                      <div className="text-xs text-gray-800 line-clamp-2">
                        {slide.description}
                      </div>
                    )}
                    <div className="text-xs font-mono text-primary">
                      Order {idx + 1} · {slide.is_enabled ? (bn ? 'সক্রিয়' : 'Enabled') : bn ? 'নিষ্ক্রিয়' : 'Disabled'}
                      {slide.cta_label ? ` · ${slide.cta_label} (${slide.cta_tab})` : ''}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() => void handleMove(idx, -1)}
                    aria-label={`Move ${slide.title} up`}
                    className="p-2 rounded-xl border border-gray-300 bg-white text-primary cursor-pointer disabled:opacity-40"
                  >
                    <ArrowUp className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === slides.length - 1}
                    onClick={() => void handleMove(idx, 1)}
                    aria-label={`Move ${slide.title} down`}
                    className="p-2 rounded-xl border border-gray-300 bg-white text-primary cursor-pointer disabled:opacity-40"
                  >
                    <ArrowDown className="w-4 h-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateSlide(slide.id, { is_enabled: !slide.is_enabled })
                    }
                    aria-label={slide.is_enabled ? 'Disable slide' : 'Enable slide'}
                    className={`flex items-center gap-1 px-3 py-2 rounded-xl border border-gray-200 text-xs font-semibold cursor-pointer ${
                      slide.is_enabled
                        ? 'bg-primary text-white'
                        : 'bg-white text-gray-800'
                    }`}
                  >
                    {slide.is_enabled ? (
                      <Eye className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                    )}
                    <span>
                      {slide.is_enabled
                        ? bn
                          ? 'চালু'
                          : 'Enabled'
                        : bn
                        ? 'বন্ধ'
                        : 'Disabled'}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartEdit(slide)}
                    aria-label={`Edit ${slide.title}`}
                    className="p-2 rounded-xl border border-gray-300 bg-white text-primary cursor-pointer"
                  >
                    <Edit2 className="w-4 h-4" aria-hidden="true" />
                  </button>

                  {confirmDeleteId === slide.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={async () => {
                          await onDeleteSlide(slide.id);
                          setConfirmDeleteId(null);
                          if (editingId === slide.id) resetForm();
                        }}
                        className="px-2.5 py-2 rounded-xl bg-primary text-white text-xs font-semibold cursor-pointer transition hover:opacity-90"
                      >
                        {bn ? 'নিশ্চিত' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2.5 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-xs font-semibold cursor-pointer"
                      >
                        {bn ? 'না' : 'No'}
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(slide.id)}
                      aria-label={`Delete ${slide.title}`}
                      className="p-2 rounded-xl border border-gray-300 bg-white text-primary cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
};

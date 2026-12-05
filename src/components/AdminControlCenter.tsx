import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Bell,
  LayoutDashboard,
  Megaphone,
  RefreshCw,
  Send,
  Trash2,
} from 'lucide-react';
import type { AdminNotificationOverview, LanguageCode, OverviewSettings } from '../types/mytime';
import { apiRequest } from '../utils/api';
import { DASHBOARD_WIDGETS, deliveryStateLabel, resolveWidgetOrder } from '../utils/productivity';

interface AdminControlCenterProps {
  settings: OverviewSettings;
  language: LanguageCode;
  onSettingsSaved: () => Promise<void>;
  onSendSelfTest: () => Promise<{ ok: boolean; error?: string }>;
}

export const AdminControlCenter: React.FC<AdminControlCenterProps> = ({
  settings,
  language,
  onSettingsSaved,
  onSendSelfTest,
}) => {
  const bn = language === 'bn';
  const [order, setOrder] = useState<string[]>(() => resolveWidgetOrder(settings.widget_order));
  const [widgets, setWidgets] = useState<Record<string, boolean>>(() => ({ ...(settings.dashboard_widgets || {}) }));
  const [showOverview, setShowOverview] = useState(settings.show_overview !== false);
  const [annText, setAnnText] = useState(settings.announcement_text || '');
  const [annEnabled, setAnnEnabled] = useState(Boolean(settings.announcement_enabled));
  const [savingDash, setSavingDash] = useState(false);
  const [dashMsg, setDashMsg] = useState<string | null>(null);

  const [notif, setNotif] = useState<AdminNotificationOverview | null>(null);
  const [notifErr, setNotifErr] = useState<string | null>(null);
  const [loadingNotif, setLoadingNotif] = useState(false);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [logFilter, setLogFilter] = useState<'all' | 'failed' | 'announcement'>('all');

  const [pushTitle, setPushTitle] = useState('');
  const [pushMsg, setPushMsg] = useState('');
  const [pushBanner, setPushBanner] = useState(false);

  useEffect(() => {
    setOrder(resolveWidgetOrder(settings.widget_order));
    setWidgets({ ...(settings.dashboard_widgets || {}) });
    setShowOverview(settings.show_overview !== false);
    setAnnText(settings.announcement_text || '');
    setAnnEnabled(Boolean(settings.announcement_enabled));
  }, [settings]);

  const loadNotif = useCallback(async () => {
    setLoadingNotif(true);
    setNotifErr(null);
    try {
      setNotif(await apiRequest<AdminNotificationOverview>('/api/admin/notifications'));
    } catch (err) {
      setNotifErr(err instanceof Error ? err.message : 'Load failed');
    } finally {
      setLoadingNotif(false);
    }
  }, []);

  useEffect(() => {
    void loadNotif();
  }, [loadNotif]);

  const move = (idx: number, dir: -1 | 1) => {
    const next = [...order];
    const j = idx + dir;
    if (j < 0 || j >= next.length) return;
    [next[idx], next[j]] = [next[j], next[idx]];
    setOrder(next);
  };

  const saveDashboard = async () => {
    setSavingDash(true);
    setDashMsg(null);
    try {
      await apiRequest('/api/admin/dashboard-settings', {
        method: 'PUT',
        body: JSON.stringify({
          widget_order: order,
          dashboard_widgets: widgets,
          show_overview: showOverview,
          announcement_text: annText.trim(),
          announcement_enabled: annEnabled && annText.trim().length > 0,
        }),
      });
      await onSettingsSaved();
      setDashMsg(bn ? 'ড্যাশবোর্ড সেটিংস সেভ হয়েছে।' : 'Dashboard settings saved.');
    } catch (err) {
      setDashMsg(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSavingDash(false);
    }
  };

  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    setActionMsg(null);
    try {
      setActionMsg(await fn());
      await loadNotif();
    } catch (err) {
      setActionMsg(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const fmt = (iso: string | null | undefined) =>
    iso
      ? new Intl.DateTimeFormat(bn ? 'bn-BD' : 'en-US', {
          timeZone: 'Asia/Dhaka',
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(iso))
      : '—';

  const lastHttp = notif?.scheduler?.recent_http?.[0];
  const schedulerOk = lastHttp?.status_code === 200;
  const lastHttpAgeMin = lastHttp ? Math.round((Date.now() - new Date(lastHttp.created).getTime()) / 60000) : null;

  const logs = (notif?.logs || []).filter((l) =>
    logFilter === 'failed'
      ? l.delivery_status === 'Failed' || l.delivery_status === 'Expired'
      : logFilter === 'announcement'
        ? l.log_kind === 'announcement'
        : true
  );

  const card = 'border border-gray-200 rounded-2xl bg-white p-5 space-y-4 shadow-sm';
  const inputCls = 'w-full rounded-xl border border-gray-300 px-3 py-2 text-sm text-gray-800 bg-white';
  const btn = 'px-3 py-2 rounded-xl text-xs font-semibold cursor-pointer disabled:opacity-50 flex items-center gap-1.5';

  return (
    <div className="space-y-6">
      {/* B. Dashboard management */}
      <section id="admin-dashboard" className={`scroll-mt-28 ${card}`} aria-labelledby="admin-dash-title">
        <h2 id="admin-dash-title" className="text-lg font-bold text-gray-800 flex items-center gap-2">
          <LayoutDashboard className="w-5 h-5 text-primary" aria-hidden="true" />
          {bn ? 'ড্যাশবোর্ড ম্যানেজমেন্ট' : 'Dashboard Management'}
        </h2>
        <label className="flex items-center gap-2 text-sm text-gray-800">
          <input type="checkbox" className="w-4 h-4 accent-[#4A90E2]" checked={showOverview} onChange={(e) => setShowOverview(e.target.checked)} />
          {bn ? 'ওভারভিউ স্লাইডার দেখান' : 'Show overview slider'}
        </label>
        <div>
          <p className="text-xs font-semibold text-gray-800 mb-2">
            {bn ? 'উইজেট দেখানো/লুকানো ও ক্রম (সব ব্যবহারকারীর জন্য)' : 'Widget visibility & order (applies to all users)'}
          </p>
          <ul className="space-y-1.5">
            {order.map((id, idx) => {
              const meta = DASHBOARD_WIDGETS.find((w) => w.id === id)!;
              return (
                <li key={id} className="flex items-center gap-2 rounded-xl border border-gray-300 px-3 py-2">
                  <input
                    type="checkbox"
                    aria-label={bn ? meta.labelBn : meta.labelEn}
                    className="w-4 h-4 accent-[#4A90E2]"
                    checked={widgets[id] !== false}
                    onChange={(e) => setWidgets({ ...widgets, [id]: e.target.checked })}
                  />
                  <span className="flex-1 text-sm text-gray-800">{bn ? meta.labelBn : meta.labelEn}</span>
                  <button type="button" onClick={() => move(idx, -1)} disabled={idx === 0} aria-label={bn ? 'উপরে' : 'Move up'} className="p-1.5 rounded-lg border border-gray-200 disabled:opacity-30 cursor-pointer">
                    <ArrowUp className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                  </button>
                  <button type="button" onClick={() => move(idx, 1)} disabled={idx === order.length - 1} aria-label={bn ? 'নিচে' : 'Move down'} className="p-1.5 rounded-lg border border-gray-200 disabled:opacity-30 cursor-pointer">
                    <ArrowDown className="w-3.5 h-3.5 text-primary" aria-hidden="true" />
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-gray-800">
            {bn ? 'ড্যাশবোর্ড ঘোষণা (সবার ড্যাশবোর্ডের উপরে দেখাবে)' : 'Dashboard announcement (shown at the top for everyone)'}
            <textarea value={annText} maxLength={500} rows={2} onChange={(e) => setAnnText(e.target.value)} className={`${inputCls} mt-1`} />
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-800">
            <input type="checkbox" className="w-4 h-4 accent-[#4A90E2]" checked={annEnabled} onChange={(e) => setAnnEnabled(e.target.checked)} />
            {bn ? 'ঘোষণা প্রকাশ করুন' : 'Publish announcement'}
          </label>
        </div>
        <div className="flex items-center gap-3">
          <button type="button" onClick={() => void saveDashboard()} disabled={savingDash} className={`${btn} bg-primary text-white`}>
            {savingDash ? '...' : bn ? 'সেভ করুন' : 'Save'}
          </button>
          {dashMsg && <span role="status" className="text-xs font-semibold text-gray-800">{dashMsg}</span>}
        </div>
      </section>

      {/* C. Notification management */}
      <section id="admin-notifications" className={`scroll-mt-28 ${card}`} aria-labelledby="admin-notif-title">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="admin-notif-title" className="text-lg font-bold text-gray-800 flex items-center gap-2">
            <Bell className="w-5 h-5 text-primary" aria-hidden="true" />
            {bn ? 'নোটিফিকেশন ম্যানেজমেন্ট' : 'Notification Management'}
          </h2>
          <button type="button" onClick={() => void loadNotif()} disabled={loadingNotif} className={`${btn} border border-gray-200 text-gray-800`}>
            <RefreshCw className={`w-3.5 h-3.5 ${loadingNotif ? 'animate-spin' : ''}`} aria-hidden="true" />
            {bn ? 'রিফ্রেশ' : 'Refresh'}
          </button>
        </div>

        {notifErr && <p role="alert" className="text-sm font-semibold text-gray-800">{notifErr}</p>}

        {notif && (
          <>
            <div className={`rounded-xl border px-4 py-3 ${schedulerOk ? 'border-blue-200 bg-blue-50' : 'border-red-200 bg-red-50'}`}>
              <div className="flex items-center gap-2 text-sm font-bold text-gray-800">
                <Activity className="w-4 h-4 text-primary" aria-hidden="true" />
                {bn ? 'Scheduler অবস্থা: ' : 'Scheduler status: '}
                {notif.scheduler === null
                  ? bn ? 'দেখা যাচ্ছে না' : 'unavailable'
                  : schedulerOk
                    ? bn ? 'সুস্থ' : 'healthy'
                    : bn ? 'সমস্যা আছে' : 'problem'}
              </div>
              <p className="text-xs text-gray-800 mt-1">
                {notif.scheduler
                  ? `${notif.scheduler.job ? `${notif.scheduler.job.jobname} · ${notif.scheduler.job.schedule} · ${notif.scheduler.job.active ? (bn ? 'চালু' : 'active') : bn ? 'বন্ধ' : 'inactive'}` : bn ? 'cron job পাওয়া যায়নি' : 'cron job not found'}${lastHttp ? ` · ${bn ? 'শেষ উত্তর' : 'last response'} HTTP ${lastHttp.status_code ?? '—'} (${lastHttpAgeMin} ${bn ? 'মিনিট আগে' : 'min ago'})` : ''}`
                  : notif.schedulerError}
              </p>
              {lastHttp && lastHttp.status_code === 401 && (
                <p className="text-xs font-semibold text-gray-800 mt-1">
                  {bn ? 'CRON_SECRET মিলছে না: Vercel ও Supabase Vault-এর মান এক করুন।' : 'CRON_SECRET mismatch between Vercel and Supabase Vault.'}
                </p>
              )}
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { l: bn ? 'সক্রিয় ডিভাইস' : 'Active devices', v: notif.totals.activeSubscriptions },
                { l: bn ? 'অপেক্ষমাণ' : 'Pending', v: notif.totals.pending },
                { l: bn ? 'ব্যর্থ (রিট্রাই যোগ্য)' : 'Failed (retryable)', v: `${notif.totals.failed} (${notif.totals.failedRetryable})` },
                { l: bn ? 'মেয়াদোত্তীর্ণ ডিভাইস' : 'Expired devices', v: notif.totals.inactiveSubscriptions },
                { l: bn ? '২৪ঘ Push সার্ভিসে পৌঁছেছে' : '24h sent to push service', v: notif.totals.sentToPushService24h },
                { l: bn ? '২৪ঘ ডিভাইসে দেখানো (নিশ্চিত)' : '24h displayed (confirmed)', v: notif.totals.displayedOnDevice24h },
                { l: bn ? 'প্রসেস হচ্ছে' : 'Processing', v: notif.totals.processing },
                { l: bn ? 'ব্যবহারকারী' : 'Users', v: notif.totals.users },
              ].map((m) => (
                <div key={m.l} className="rounded-xl border border-gray-300 px-3 py-2">
                  <div className="text-[11px] text-gray-800">{m.l}</div>
                  <div className="text-lg font-bold text-gray-800">{m.v}</div>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-gray-800">
              {bn
                ? '"Push সার্ভিসে পৌঁছেছে" মানে Google/Apple/Mozilla গ্রহণ করেছে; "ডিভাইসে দেখানো" কেবল তখনই গণনা হয় যখন ডিভাইস নিজে নিশ্চিত করে।'
                : '"Sent to push service" means the browser vendor accepted it; "displayed" is only counted when the device itself confirms.'}
            </p>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void act(async () => {
                    const r = await onSendSelfTest();
                    return r.ok ? (bn ? 'টেস্ট নোটিফিকেশন Push সার্ভিসে পাঠানো হয়েছে।' : 'Test sent to push service.') : r.error || 'Failed';
                  })
                }
                className={`${btn} bg-primary text-white`}
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {bn ? 'আমাকে টেস্ট পাঠান' : 'Send me a test'}
              </button>
              <button
                type="button"
                disabled={busy || notif.totals.failedRetryable === 0}
                onClick={() =>
                  void act(async () => {
                    const r = await apiRequest<{ reset: number }>('/api/admin/notifications/retry-failed', { method: 'POST' });
                    return bn ? `${r.reset}টি ব্যর্থ নোটিফিকেশন আবার চেষ্টা করা হয়েছে।` : `${r.reset} failed deliveries retried.`;
                  })
                }
                className={`${btn} border border-gray-200 text-gray-800`}
              >
                <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                {bn ? 'ব্যর্থগুলো আবার চেষ্টা' : 'Retry failed'}
              </button>
              <button
                type="button"
                disabled={busy || notif.totals.inactiveSubscriptions === 0}
                onClick={() => {
                  if (!window.confirm(bn ? 'মেয়াদোত্তীর্ণ ডিভাইসগুলো মুছে ফেলবেন?' : 'Remove expired subscriptions?')) return;
                  void act(async () => {
                    const r = await apiRequest<{ removed: number }>('/api/admin/notifications/cleanup-expired', { method: 'POST' });
                    return bn ? `${r.removed}টি মেয়াদোত্তীর্ণ ডিভাইস মুছে ফেলা হয়েছে।` : `${r.removed} expired subscriptions removed.`;
                  });
                }}
                className={`${btn} border border-gray-200 text-gray-800`}
              >
                <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                {bn ? 'মেয়াদোত্তীর্ণ মুছুন' : 'Remove expired'}
              </button>
            </div>
            {actionMsg && <p role="status" className="text-sm font-semibold text-primary">{actionMsg}</p>}

            {/* Announcements */}
            <form
              className="rounded-xl border border-gray-300 p-4 space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (!pushTitle.trim() || !pushMsg.trim()) return;
                if (!window.confirm(bn ? `সব ${notif.totals.activeSubscriptions}টি ডিভাইসে পাঠাবেন?` : `Send to all ${notif.totals.activeSubscriptions} devices?`)) return;
                void act(async () => {
                  const r = await apiRequest<{ attempted: number; acceptedByPushService: number; failed: number; expired: number }>(
                    '/api/admin/announcements',
                    { method: 'POST', body: JSON.stringify({ title: pushTitle.trim(), message: pushMsg.trim(), url: '/', also_show_on_dashboard: pushBanner }) }
                  );
                  setPushTitle('');
                  setPushMsg('');
                  if (pushBanner) await onSettingsSaved();
                  return bn
                    ? `${r.attempted}টি ডিভাইসের মধ্যে ${r.acceptedByPushService}টি Push সার্ভিসে পৌঁছেছে, ব্যর্থ ${r.failed}, মেয়াদোত্তীর্ণ ${r.expired}।`
                    : `${r.acceptedByPushService}/${r.attempted} accepted by push service, ${r.failed} failed, ${r.expired} expired.`;
                });
              }}
            >
              <h3 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                <Megaphone className="w-4 h-4 text-primary" aria-hidden="true" />
                {bn ? 'প্রশাসনিক ঘোষণা পাঠান (Push)' : 'Send administrative announcement (Push)'}
              </h3>
              <input value={pushTitle} onChange={(e) => setPushTitle(e.target.value)} maxLength={120} placeholder={bn ? 'শিরোনাম' : 'Title'} className={inputCls} aria-label={bn ? 'শিরোনাম' : 'Title'} />
              <textarea value={pushMsg} onChange={(e) => setPushMsg(e.target.value)} maxLength={500} rows={2} placeholder={bn ? 'বার্তা' : 'Message'} className={inputCls} aria-label={bn ? 'বার্তা' : 'Message'} />
              <label className="flex items-center gap-2 text-xs text-gray-800">
                <input type="checkbox" className="w-4 h-4 accent-[#4A90E2]" checked={pushBanner} onChange={(e) => setPushBanner(e.target.checked)} />
                {bn ? 'ড্যাশবোর্ড ঘোষণা হিসেবেও দেখান' : 'Also show as dashboard announcement'}
              </label>
              <button type="submit" disabled={busy || !pushTitle.trim() || !pushMsg.trim() || notif.totals.activeSubscriptions === 0} className={`${btn} bg-primary text-white`}>
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                {bn ? 'সবাইকে পাঠান' : 'Send to everyone'}
              </button>
            </form>

            {/* Subscriptions */}
            <div>
              <h3 className="text-sm font-bold text-gray-800 mb-2">{bn ? 'নোটিফিকেশন সাবস্ক্রিপশন' : 'Notification subscriptions'}</h3>
              {notif.subscriptions.length === 0 ? (
                <p className="text-sm text-gray-800">{bn ? 'কোনো ডিভাইস নিবন্ধিত নেই।' : 'No devices registered.'}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-gray-800">
                    <thead>
                      <tr className="text-left border-b border-gray-100">
                        <th className="py-1.5 pr-2">{bn ? 'ব্যবহারকারী' : 'User'}</th>
                        <th className="py-1.5 pr-2">{bn ? 'ডিভাইস' : 'Device'}</th>
                        <th className="py-1.5 pr-2">{bn ? 'সার্ভিস' : 'Service'}</th>
                        <th className="py-1.5 pr-2">{bn ? 'অবস্থা' : 'Status'}</th>
                        <th className="py-1.5 pr-2">{bn ? 'শেষ সফল' : 'Last success'}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {notif.subscriptions.map((s) => (
                        <tr key={s.id} className="border-b border-gray-200 align-top">
                          <td className="py-1.5 pr-2 break-all">{s.owner_email || s.owner_id.slice(0, 8)}</td>
                          <td className="py-1.5 pr-2">{s.device_label}</td>
                          <td className="py-1.5 pr-2">{s.endpoint_host}</td>
                          <td className="py-1.5 pr-2 font-semibold">
                            {s.is_active ? (bn ? 'সক্রিয়' : 'Active') : bn ? 'মেয়াদোত্তীর্ণ' : 'Expired'}
                            {s.failure_reason && <div className="font-normal text-[10px]">{s.failure_reason.slice(0, 80)}</div>}
                          </td>
                          <td className="py-1.5 pr-2">{fmt(s.last_success_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Delivery history */}
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <h3 className="text-sm font-bold text-gray-800">{bn ? 'ডেলিভারি ইতিহাস (সাম্প্রতিক ২০০)' : 'Delivery history (latest 200)'}</h3>
                <select value={logFilter} onChange={(e) => setLogFilter(e.target.value as typeof logFilter)} className="rounded-lg border border-gray-300 px-2 py-1 text-xs" aria-label={bn ? 'ফিল্টার' : 'Filter'}>
                  <option value="all">{bn ? 'সব' : 'All'}</option>
                  <option value="failed">{bn ? 'ব্যর্থ/মেয়াদোত্তীর্ণ' : 'Failed/expired'}</option>
                  <option value="announcement">{bn ? 'ঘোষণা' : 'Announcements'}</option>
                </select>
              </div>
              {logs.length === 0 ? (
                <p className="text-sm text-gray-800">{bn ? 'কোনো রেকর্ড নেই।' : 'No records.'}</p>
              ) : (
                <ul className="space-y-1.5 max-h-96 overflow-y-auto">
                  {logs.map((l) => (
                    <li key={l.id} className="rounded-lg border border-gray-200 px-3 py-2 text-xs text-gray-800">
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold truncate">{l.title}</span>
                        <span className="shrink-0 font-semibold text-primary">{deliveryStateLabel(l, bn)}</span>
                      </div>
                      <div className="flex justify-between gap-2 text-[11px]">
                        <span className="truncate">{l.owner_email || ''}{l.http_status ? ` · HTTP ${l.http_status}` : ''}</span>
                        <span className="shrink-0">{fmt(l.created_at)}</span>
                      </div>
                      {l.error_info && <div className="text-[11px] mt-0.5 break-words">{l.error_info.slice(0, 200)}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </section>
    </div>
  );
};

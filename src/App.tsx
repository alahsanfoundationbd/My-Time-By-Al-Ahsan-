import React, { useCallback, useEffect, useState } from 'react';
import type {
  AppSettings,
  Category,
  Habit,
  HabitFrequency,
  HabitLog,
  LanguageCode,
  NotificationDiagnostics,
  NotificationLog,
  NotificationSubscription,
  OverviewPayload,
  OverviewSettings,
  PrayerName,
  PrayerSettings,
  PrayerTimeLog,
  Profile,
  Reminder,
  ReminderSchedule,
  SystemCapabilities,
  Task,
} from './types/mytime';
import {
  ApiError,
  apiRequest,
  getBrowserSupabaseClient,
  getMemoryAuthToken,
  markAuthReady,
  resetAuthReady,
  setMemoryAuthToken,
  setUnauthorizedHandler,
  type ApiRequestOptions,
} from './utils/api';
import { AuthScreen } from './components/AuthScreen';
import { Layout, type ActiveTab } from './components/Layout';
import { DashboardView } from './components/DashboardView';
import { RemindersView } from './components/RemindersView';
import { ReminderModal } from './components/ReminderModal';
import { PrayerView } from './components/PrayerView';
import { CalendarHabitsView } from './components/CalendarHabitsView';
import { NotificationCenterView } from './components/NotificationCenterView';
import { SettingsView } from './components/SettingsView';
import { AdminOverviewView } from './components/AdminOverviewView';
import { usePushNotifications } from './hooks/usePushNotifications';
import { TasksView, type TaskFormPayload } from './components/TasksView';
import { AnalyticsView } from './components/AnalyticsView';
import { AdminControlCenter } from './components/AdminControlCenter';

const ROUTABLE_TABS: ActiveTab[] = [
  'dashboard',
  'reminders',
  'tasks',
  'prayer',
  'calendar',
  'notifications',
  'analytics',
  'settings',
  'admin',
];

/** Maps a path like "/reminders" (used in push payloads) to an in-app tab. */
function tabFromPath(pathname: string): ActiveTab | null {
  const seg = pathname.replace(/^\/+/, '').split('/')[0];
  return (ROUTABLE_TABS as string[]).includes(seg) ? (seg as ActiveTab) : null;
}

interface DashboardResponse {
  profile: Profile;
  appSettings: AppSettings;
  reminders: Reminder[];
  schedules: ReminderSchedule[];
  categories: Category[];
  prayerSettings: PrayerSettings | null;
  prayerLogs: PrayerTimeLog[];
  habits: Habit[];
  habitLogs: HabitLog[];
  subscriptions: NotificationSubscription[];
  notificationLogs: NotificationLog[];
  capabilities: SystemCapabilities;
  overview?: OverviewPayload;
  tasks?: Task[];
  tasksAvailable?: boolean;
}

interface AuthStatusResponse {
  supabaseConfigured: boolean;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  ownerClaimed: boolean;
  envOwnerConfigured: boolean;
  vapidConfigured: boolean;
  vapidPublicKey: string | null;
  cronConfigured: boolean;
  storageMode: 'supabase' | 'local';
}

const DEFAULT_OVERVIEW_SETTINGS: OverviewSettings = {
  id: 'default',
  owner_id: 'default',
  rotation_interval_seconds: 3,
  auto_play: true,
  show_metrics_overlay: true,
  created_at: '',
  updated_at: '',
};

export default function App() {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [authenticated, setAuthenticated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorCode, setLoadErrorCode] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const [language, setLanguage] = useState<LanguageCode>('bn');
  const [activeTab, setActiveTabState] = useState<ActiveTab>(() =>
    typeof window !== 'undefined' ? tabFromPath(window.location.pathname) || 'dashboard' : 'dashboard'
  );
  const setActiveTab = useCallback((requested: ActiveTab) => {
    const tab: ActiveTab = ROUTABLE_TABS.includes(requested) ? requested : 'dashboard';
    setActiveTabState(tab);
    if (typeof window !== 'undefined') {
      const target = tab === 'dashboard' ? '/' : `/${tab}`;
      if (window.location.pathname !== target) {
        window.history.replaceState(null, '', target);
      }
    }
  }, []);
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [diagnostics, setDiagnostics] = useState<NotificationDiagnostics | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingReminder, setEditingReminder] = useState<Reminder | null>(null);

  const refreshDiagnostics = useCallback(async (options?: ApiRequestOptions) => {
    try {
      const diag = await apiRequest<NotificationDiagnostics>(
        '/api/notifications/diagnostics',
        options
      );
      setDiagnostics(diag);
    } catch {
      // non-fatal diagnostic fetch
    }
  }, []);

  const refreshDashboard = useCallback(
    async (options?: ApiRequestOptions) => {
      const res = await apiRequest<DashboardResponse>('/api/dashboard', options);
      setData(res);
      if (res.appSettings?.language) {
        setLanguage(res.appSettings.language);
      } else if (res.profile?.language) {
        setLanguage(res.profile.language);
      }
      void refreshDiagnostics(options);
    },
    [refreshDiagnostics]
  );

  const push = usePushNotifications(
    data?.capabilities.vapidPublicKey || authStatus?.vapidPublicKey || null,
    () => {
      void refreshDashboard();
    }
  );

  // Initial auth bootstrap: block all background protected API calls until complete
  useEffect(() => {
    let active = true;
    resetAuthReady();
    (async () => {
      try {
        const status = await apiRequest<AuthStatusResponse>('/api/auth/status', {
          skipAuthWait: true,
        });
        if (!active) return;
        setAuthStatus(status);

        if (status.supabaseConfigured) {
          const sb = getBrowserSupabaseClient(
            status.supabaseUrl,
            status.supabaseAnonKey
          );
          if (sb) {
            const { data: sessionData, error: sessionErr } =
              await sb.auth.getSession();
            if (sessionErr) {
              console.warn(
                '[MyTime Auth] Session check returned error:',
                sessionErr.message
              );
            }
            if (sessionData.session?.access_token) {
              setMemoryAuthToken(sessionData.session.access_token);
              try {
                await refreshDashboard({
                  skipAuthWait: true,
                  suppressUnauthorizedCallback: true,
                });
                if (active) {
                  setAuthenticated(true);
                  setAuthNotice(null);
                }
              } catch (err) {
                if (
                  err instanceof ApiError &&
                  (err.status === 401 || err.status === 403)
                ) {
                  console.warn(
                    '[MyTime Auth] Stored session rejected by server, clearing session:',
                    err.message
                  );
                  setMemoryAuthToken(null);
                  await sb.auth.signOut().catch(() => {});
                  if (active) {
                    setAuthNotice(err.message);
                  }
                } else {
                  throw err;
                }
              }
            }
          }
        } else if (getMemoryAuthToken()) {
          try {
            await refreshDashboard({
              skipAuthWait: true,
              suppressUnauthorizedCallback: true,
            });
            if (active) {
              setAuthenticated(true);
              setAuthNotice(null);
            }
          } catch (err) {
            if (
              err instanceof ApiError &&
              (err.status === 401 || err.status === 403)
            ) {
              setMemoryAuthToken(null);
              if (active) setAuthNotice(err.message);
            } else {
              throw err;
            }
          }
        }
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'Unable to reach MyTime server.';
        const code =
          err instanceof ApiError ? err.serverCode || err.code : null;
        if (code === 'SUPABASE_SCHEMA_MISSING') {
          console.warn('[MyTime Init] Database schema setup required:', msg);
        } else {
          console.error('[MyTime Init] Startup connection failed:', msg);
        }
        if (active) {
          setLoadError(msg);
          setLoadErrorCode(code);
        }
      } finally {
        markAuthReady();
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
      markAuthReady();
    };
  }, [refreshDashboard]);

  // Global handler for expired/rejected sessions on subsequent protected API calls
  useEffect(() => {
    setUnauthorizedHandler((message) => {
      setMemoryAuthToken(null);
      setAuthenticated(false);
      setData(null);
      setDiagnostics(null);
      setAuthNotice(message || 'Your session expired. Please sign in again.');
      const sb = getBrowserSupabaseClient(
        authStatus?.supabaseUrl,
        authStatus?.supabaseAnonKey
      );
      if (sb) {
        void sb.auth.signOut().catch(() => {});
      }
    });
    return () => {
      setUnauthorizedHandler(null);
    };
  }, [authStatus]);

  // Keep in-memory access token synchronized when Supabase refreshes or signs out session
  useEffect(() => {
    if (!authStatus?.supabaseConfigured) return;
    const sb = getBrowserSupabaseClient(
      authStatus.supabaseUrl,
      authStatus.supabaseAnonKey
    );
    if (!sb) return;
    const {
      data: { subscription },
    } = sb.auth.onAuthStateChange(async (event, session) => {
      setMemoryAuthToken(session?.access_token ?? null);
      if (event === 'SIGNED_IN' && session?.access_token && !authenticated) {
        try {
          await refreshDashboard({
            skipAuthWait: true,
            suppressUnauthorizedCallback: true,
          });
          setAuthenticated(true);
          setAuthNotice(null);
        } catch (err) {
          console.warn('[MyTime Auth] onAuthStateChange auto-login failed:', err);
        }
      } else if (event === 'SIGNED_OUT') {
        setAuthenticated(false);
        setData(null);
        setDiagnostics(null);
      }
    });
    return () => {
      subscription.unsubscribe();
    };
  }, [authStatus, authenticated, refreshDashboard]);

  // Listen for Service Worker notification click & incoming push messages
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    const handler = async (event: MessageEvent) => {
      const msg = event.data as {
        type?: string;
        action?: string;
        reminderId?: string | null;
      };
      if (msg?.type === 'MYTIME_PUSH_RECEIVED' && authenticated) {
        void refreshDashboard();
        return;
      }
      if (msg?.type === 'MYTIME_NOTIFICATION_CLICK') {
        if (
          msg.action === 'snooze' &&
          msg.reminderId &&
          authenticated &&
          getMemoryAuthToken()
        ) {
          try {
            await apiRequest(`/api/reminders/${msg.reminderId}/snooze`, {
              method: 'POST',
              body: JSON.stringify({ minutes: 10 }),
            });
            await refreshDashboard();
          } catch (err) {
            console.warn(
              '[MyTime SW] Notification snooze action failed:',
              err instanceof Error ? err.message : 'Unknown error'
            );
          }
        } else {
          const urlPath = typeof (msg as { url?: string }).url === 'string' ? (msg as { url?: string }).url! : '/reminders';
          setActiveTab(tabFromPath(urlPath.split('?')[0]) || 'reminders');
        }
      }
    };
    navigator.serviceWorker.addEventListener('message', handler);
    return () => navigator.serviceWorker.removeEventListener('message', handler);
  }, [authenticated, refreshDashboard, setActiveTab]);

  // App opened from a notification "Snooze" action while closed: /?action=snooze&reminderId=...
  useEffect(() => {
    if (!authenticated || typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    const reminderId = params.get('reminderId');
    if (params.get('action') !== 'snooze' || !reminderId) return;
    window.history.replaceState(null, '', window.location.pathname);
    void (async () => {
      try {
        await apiRequest(`/api/reminders/${encodeURIComponent(reminderId)}/snooze`, {
          method: 'POST',
          body: JSON.stringify({ minutes: 10 }),
        });
        await refreshDashboard();
        setActiveTab('reminders');
      } catch (err) {
        console.warn('[MyTime] Snooze from notification failed:', err instanceof Error ? err.message : err);
      }
    })();
  }, [authenticated, refreshDashboard, setActiveTab]);

  const handleAuthenticated = async () => {
    try {
      setAuthNotice(null);
      await refreshDashboard({
        skipAuthWait: true,
        suppressUnauthorizedCallback: true,
      });
      markAuthReady();
      setAuthenticated(true);
    } catch (err) {
      setMemoryAuthToken(null);
      setAuthenticated(false);
      throw err;
    }
  };

  const handleLogout = async () => {
    const sb = getBrowserSupabaseClient(
      authStatus?.supabaseUrl,
      authStatus?.supabaseAnonKey
    );
    if (sb) await sb.auth.signOut().catch(() => {});
    await apiRequest('/api/auth/logout', {
      method: 'POST',
      skipAuthWait: true,
    }).catch(() => {});
    setMemoryAuthToken(null);
    setAuthenticated(false);
    setData(null);
    setDiagnostics(null);
    setLoadError(null);
    setLoadErrorCode(null);
    setAuthNotice(null);
    const status = await apiRequest<AuthStatusResponse>('/api/auth/status', {
      skipAuthWait: true,
    });
    setAuthStatus(status);
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-50 text-gray-800 flex items-center justify-center p-6">
        <div className="flex flex-col items-center gap-4 rounded-2xl border border-gray-200 bg-white px-10 py-8 shadow-sm">
          <img src="/pwa-192x192.png" alt="" className="h-14 w-14 rounded-xl animate-pulse" />
          <div className="text-center">
            <p className="text-lg font-bold text-gray-900">MyTime</p>
            <p className="text-sm text-gray-500">{language === 'bn' ? 'লোড হচ্ছে...' : 'Loading...'}</p>
          </div>
        </div>
      </div>
    );
  }

  if (loadError) {
    const isSchemaOrPermission =
      loadErrorCode === 'SUPABASE_SCHEMA_MISSING' ||
      loadError.includes('001_initial_schema.sql') ||
      loadError.includes('004_fix_permissions.sql') ||
      loadError.includes('005_overview_and_notification_fixes.sql') ||
      loadError.includes('permission denied') ||
      loadError.includes('profiles');
    return (
      <div className="min-h-screen bg-slate-50 text-gray-800 flex items-center justify-center p-6">
        <div className="max-w-lg w-full border border-gray-200 rounded-2xl p-6 space-y-4 bg-white shadow-sm">
          <div className="flex items-center gap-3 rounded-xl bg-primary px-3 py-3 text-white">
            <img src="/pwa-192x192.png" alt="" className="h-10 w-10 rounded-lg bg-white object-contain p-1" />
            <p className="text-sm font-bold">MyTime</p>
          </div>
          <h1 className="text-lg font-bold text-gray-800">
            {isSchemaOrPermission ? 'Database Setup & Permissions Required' : 'Connection Error'}
          </h1>
          <p className="text-sm text-gray-800 leading-relaxed">{loadError}</p>
          {isSchemaOrPermission && (
            <div className="space-y-2">
              <p className="text-xs font-semibold text-gray-800">
                To resolve table permissions and schema in Supabase:
              </p>
              <ol className="list-decimal pl-5 space-y-1.5 text-xs text-gray-800">
                <li>Open your Supabase Dashboard and go to <strong>SQL Editor</strong>.</li>
                <li>
                  Run <code>supabase/migrations/004_fix_permissions.sql</code> and <code>005_overview_and_notification_fixes.sql</code>.
                </li>
                <li>
                  Verify that <code>SUPABASE_SERVICE_ROLE_KEY</code> in Vercel is the secret service_role key (not the public anon key).
                </li>
                <li>Click <strong>Retry</strong> below.</li>
              </ol>
            </div>
          )}
          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 rounded-xl bg-primary text-white text-sm font-semibold cursor-pointer transition hover:opacity-90"
            >
              {isSchemaOrPermission ? 'Retry' : 'Reload'}
            </button>
            {(authStatus?.supabaseConfigured || getMemoryAuthToken()) && (
              <button
                type="button"
                onClick={() => {
                  void handleLogout();
                }}
                className="px-4 py-2 rounded-xl border border-gray-300 bg-white text-gray-800 text-sm font-semibold cursor-pointer"
              >
                Sign Out
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  if (!authenticated || !data || !authStatus) {
    return (
      <AuthScreen
        authStatus={
          authStatus || {
            supabaseConfigured: false,
            ownerClaimed: false,
            envOwnerConfigured: false,
          }
        }
        language={language}
        sessionNotice={authNotice}
        onLanguageChange={setLanguage}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const tz = data.appSettings?.timezone || data.profile?.timezone || 'Asia/Dhaka';
  const overview = data.overview || {
    publishedSlides: [],
    allSlides: [],
    settings: DEFAULT_OVERVIEW_SETTINGS,
    canManage: data.profile.role === 'owner',
  };

  const handleSaveReminder = async (payload: {
    id?: string;
    title: string;
    description: string;
    notes?: string;
    due_date: string;
    due_time: string;
    timezone: string;
    category_name: string;
    priority: 'low' | 'medium' | 'high';
    repeat_type: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
    repeat_interval: number;
    repeat_unit: 'days' | 'weeks' | 'months' | 'years';
    repeat_weekdays: number[];
    advance_minutes: number[];
    sound_preference: 'default' | 'chime' | 'bell' | 'silent';
    is_enabled: boolean;
    recovery_policy: 'send_within_window' | 'skip_if_stale' | 'reschedule_next';
  }) => {
    if (payload.id) {
      const { id, ...rest } = payload;
      await apiRequest(`/api/reminders/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(rest),
      });
    } else {
      await apiRequest('/api/reminders', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    }
    await refreshDashboard();
  };

  const tasks = data.tasks || [];
  const activeReminders = data.reminders.filter((r) => !r.archived_at);
  const tasksAvailable = data.tasksAvailable !== false;

  const createTask = async (payload: Partial<TaskFormPayload> & { title: string }) => {
    await apiRequest('/api/tasks', { method: 'POST', body: JSON.stringify(payload) });
    await refreshDashboard();
  };
  const updateTask = async (id: string, patch: Partial<TaskFormPayload> & { archived?: boolean }) => {
    await apiRequest(`/api/tasks/${id}`, { method: 'PATCH', body: JSON.stringify(patch) });
    await refreshDashboard();
  };
  const deleteTask = async (id: string) => {
    await apiRequest(`/api/tasks/${id}`, { method: 'DELETE' });
    await refreshDashboard();
  };
  const sendSelfTest = async (): Promise<{ ok: boolean; error?: string }> => {
    try {
      const res = await apiRequest<{ ok: boolean; error?: string }>('/api/push/test', { method: 'POST' });
      await refreshDashboard();
      return res;
    } catch (err) {
      await refreshDashboard();
      return { ok: false, error: err instanceof Error ? err.message : 'Test failed.' };
    }
  };

  return (
    <Layout
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onNewReminder={() => {
        setEditingReminder(null);
        setModalOpen(true);
      }}
      onLogout={handleLogout}
      language={language}
      ownerName={data.profile.full_name}
      userEmail={data.profile.email}
      userAvatar={data.profile.avatar_url}
      canManageAdmin={overview.canManage}
    >
      {activeTab === 'dashboard' && (
        <DashboardView
          reminders={activeReminders}
          prayerSettings={data.prayerSettings}
          prayerLogs={data.prayerLogs}
          habits={data.habits}
          habitLogs={data.habitLogs}
          notificationLogs={data.notificationLogs}
          subscriptions={data.subscriptions}
          appSettings={data.appSettings}
          capabilities={data.capabilities}
          overviewSlides={overview.publishedSlides}
          overviewSettings={overview.settings}
          canManageOverview={overview.canManage}
          language={language}
          pushPermission={push.permission}
          pushSubEndpoint={push.subEndpoint}
          pushBusy={push.busy}
          pushError={push.error}
          onEnablePush={() => {
            void push.enableAndSubscribe();
          }}
          onQuickAdd={async (p) => {
            await apiRequest('/api/reminders', {
              method: 'POST',
              body: JSON.stringify({
                ...p,
                timezone: tz,
                priority: data.appSettings?.default_priority || 'medium',
                advance_minutes:
                  (data.appSettings?.default_advance_minutes ?? 10) > 0
                    ? [0, data.appSettings?.default_advance_minutes ?? 10]
                    : [0],
                sound_preference: data.appSettings?.default_sound || 'default',
              }),
            });
            await refreshDashboard();
          }}
          onCompleteReminder={async (id) => {
            await apiRequest(`/api/reminders/${id}/complete`, { method: 'POST' });
            await refreshDashboard();
          }}
          onNavigate={setActiveTab}
          onEditReminder={(r) => {
            setEditingReminder(r);
            setModalOpen(true);
          }}
          tasks={tasks}
          tasksAvailable={tasksAvailable}
          onQuickAddTask={async (p) => createTask(p)}
          onToggleTask={async (task) => updateTask(task.id, { status: task.status === 'done' ? 'todo' : 'done' })}
        />
      )}

      {activeTab === 'tasks' && (
        <TasksView
          tasks={tasks}
          tasksAvailable={tasksAvailable}
          categories={data.categories.map((c) => c.name)}
          timezone={tz}
          language={language}
          onCreate={createTask}
          onUpdate={updateTask}
          onDelete={deleteTask}
        />
      )}

      {activeTab === 'analytics' && (
        <AnalyticsView
          reminders={data.reminders}
          tasks={tasks}
          notificationLogs={data.notificationLogs}
          timezone={tz}
          language={language}
        />
      )}

      {activeTab === 'reminders' && (
        <RemindersView
          reminders={data.reminders}
          onArchiveReminder={async (id, archived) => {
            await apiRequest(`/api/reminders/${id}/archive`, {
              method: 'POST',
              body: JSON.stringify({ archived }),
            });
            await refreshDashboard();
          }}
          language={language}
          onNewReminder={() => {
            setEditingReminder(null);
            setModalOpen(true);
          }}
          onEditReminder={(r) => {
            setEditingReminder(r);
            setModalOpen(true);
          }}
          onCompleteReminder={async (id) => {
            await apiRequest(`/api/reminders/${id}/complete`, { method: 'POST' });
            await refreshDashboard();
          }}
          onSnoozeReminder={async (id, minutes) => {
            await apiRequest(`/api/reminders/${id}/snooze`, {
              method: 'POST',
              body: JSON.stringify({ minutes }),
            });
            await refreshDashboard();
          }}
          onToggleEnabled={async (r) => {
            await apiRequest(`/api/reminders/${r.id}`, {
              method: 'PATCH',
              body: JSON.stringify({ is_enabled: !r.is_enabled }),
            });
            await refreshDashboard();
          }}
          onDeleteReminder={async (id) => {
            await apiRequest(`/api/reminders/${id}`, { method: 'DELETE' });
            await refreshDashboard();
          }}
        />
      )}

      {activeTab === 'prayer' && (
        <PrayerView
          prayerSettings={data.prayerSettings}
          prayerLogs={data.prayerLogs}
          timezone={tz}
          language={language}
          onSaveSettings={async (payload) => {
            await apiRequest('/api/prayers/settings', {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onTogglePrayer={async (payload: {
            prayer_date: string;
            prayer_name: PrayerName;
            completed: boolean;
          }) => {
            await apiRequest('/api/prayers/toggle', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
        />
      )}

      {activeTab === 'calendar' && (
        <CalendarHabitsView
          reminders={activeReminders}
          habits={data.habits}
          habitLogs={data.habitLogs}
          timezone={tz}
          language={language}
          onEditReminder={(r) => {
            setEditingReminder(r);
            setModalOpen(true);
          }}
          onCompleteReminder={async (id) => {
            await apiRequest(`/api/reminders/${id}/complete`, { method: 'POST' });
            await refreshDashboard();
          }}
          onDeleteReminder={async (id) => {
            await apiRequest(`/api/reminders/${id}`, { method: 'DELETE' });
            await refreshDashboard();
          }}
          onCreateHabit={async (payload: {
            title: string;
            frequency: HabitFrequency;
            target_time: string | null;
          }) => {
            await apiRequest('/api/habits', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onDeleteHabit={async (id) => {
            await apiRequest(`/api/habits/${id}`, { method: 'DELETE' });
            await refreshDashboard();
          }}
          onToggleHabit={async (payload) => {
            await apiRequest(`/api/habits/${payload.habitId}/toggle`, {
              method: 'POST',
              body: JSON.stringify({
                log_date: payload.log_date,
                completed: payload.completed,
              }),
            });
            await refreshDashboard();
          }}
        />
      )}

      {activeTab === 'notifications' && (
        <NotificationCenterView
          logs={data.notificationLogs}
          schedules={data.schedules}
          subscriptions={data.subscriptions}
          capabilities={data.capabilities}
          diagnostics={diagnostics}
          language={language}
          pushSupported={push.supported}
          pushSwReady={push.swReady}
          pushKeyMatches={push.keyMatches}
          pushPermission={push.permission}
          pushSubEndpoint={push.subEndpoint}
          pushBusy={push.busy}
          pushError={push.error}
          onEnablePush={() => {
            void push.enableAndSubscribe();
          }}
          onUnsubscribePush={() => {
            void push.unsubscribe();
          }}
          onSendTestPush={async () => {
            try {
              const res = await apiRequest<{ ok: boolean; error?: string }>(
                '/api/push/test',
                { method: 'POST' }
              );
              await refreshDashboard();
              return res;
            } catch (err) {
              await refreshDashboard();
              return {
                ok: false,
                error: err instanceof Error ? err.message : 'Test failed.',
              };
            }
          }}
          onScheduleTestReminder={async () => {
            try {
              const res = await apiRequest<{ scheduledAtUtc: string }>(
                '/api/push/test-scheduled',
                {
                  method: 'POST',
                  body: JSON.stringify({ delaySeconds: 10 }),
                }
              );
              await refreshDashboard();
              return {
                ok: true,
                message:
                  language === 'bn'
                    ? `১০ সেকেন্ডের টেস্ট রিমাইন্ডার তৈরি হয়েছে (${res.scheduledAtUtc})।`
                    : `Test reminder scheduled for ${res.scheduledAtUtc} (+10s).`,
              };
            } catch (err) {
              return {
                ok: false,
                error: err instanceof Error ? err.message : 'Schedule failed.',
              };
            }
          }}
          onDispatchNow={async () => {
            await apiRequest('/api/notifications/dispatch-now', {
              method: 'POST',
            });
            await refreshDashboard();
          }}
          onRetrySchedule={async (scheduleId: string) => {
            await apiRequest(`/api/notifications/retry/${scheduleId}`, {
              method: 'POST',
            });
            await refreshDashboard();
          }}
          onClearHistory={async () => {
            await apiRequest('/api/notifications/history', {
              method: 'DELETE',
            });
            await refreshDashboard();
          }}
        />
      )}

      {activeTab === 'admin' && overview.canManage && (
        <nav
          aria-label={language === 'bn' ? 'অ্যাডমিন বিভাগ' : 'Admin sections'}
          className="sticky top-[84px] z-20 -mx-1 mb-4 flex gap-1 overflow-x-auto rounded-2xl border border-gray-200 bg-white/95 p-1.5 shadow-sm backdrop-blur"
        >
          {(language === 'bn'
            ? [
                ['admin-status', 'সিস্টেম অবস্থা'],
                ['admin-slider-settings', 'স্লাইডার সেটিংস'],
                ['admin-slide-editor', 'নতুন স্লাইড'],
                ['admin-slides', 'স্লাইড তালিকা'],
                ['admin-dashboard', 'ড্যাশবোর্ড'],
                ['admin-notifications', 'নোটিফিকেশন'],
              ]
            : [
                ['admin-status', 'System status'],
                ['admin-slider-settings', 'Slider settings'],
                ['admin-slide-editor', 'New slide'],
                ['admin-slides', 'Slides'],
                ['admin-dashboard', 'Dashboard'],
                ['admin-notifications', 'Notifications'],
              ]
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
              className="cursor-pointer whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium text-gray-700 transition hover:bg-blue-50 hover:text-primary"
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {activeTab === 'admin' && (
        <AdminOverviewView
          slides={overview.allSlides}
          settings={overview.settings}
          diagnostics={diagnostics}
          language={language}
          canManage={overview.canManage}
          onCreateSlide={async (payload) => {
            await apiRequest('/api/overview/slides', {
              method: 'POST',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onUpdateSlide={async (id, payload) => {
            await apiRequest(`/api/overview/slides/${id}`, {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onDeleteSlide={async (id) => {
            await apiRequest(`/api/overview/slides/${id}`, {
              method: 'DELETE',
            });
            await refreshDashboard();
          }}
          onReorderSlides={async (slideIds) => {
            await apiRequest('/api/overview/slides/reorder', {
              method: 'PUT',
              body: JSON.stringify({ slideIds }),
            });
            await refreshDashboard();
          }}
          onUpdateSettings={async (payload) => {
            await apiRequest('/api/overview/settings', {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onNavigate={(tab) => setActiveTab(tab as ActiveTab)}
        />
      )}

      {activeTab === 'admin' && overview.canManage && (
        <div className="mt-6">
          <AdminControlCenter
            settings={overview.settings}
            language={language}
            onSettingsSaved={() => refreshDashboard()}
            onSendSelfTest={sendSelfTest}
          />
        </div>
      )}

      {activeTab === 'settings' && (
        <SettingsView
          profile={data.profile}
          appSettings={data.appSettings}
          capabilities={data.capabilities}
          language={language}
          pushPermission={push.permission}
          subEndpoint={push.subEndpoint}
          canManageAdmin={overview.canManage}
          onOpenAdmin={() => setActiveTab('admin')}
          onUpdateProfile={async (payload) => {
            await apiRequest('/api/me', {
              method: 'PATCH',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onUpdateSettings={async (payload) => {
            await apiRequest('/api/settings', {
              method: 'PUT',
              body: JSON.stringify(payload),
            });
            await refreshDashboard();
          }}
          onExportBackup={async () => {
            const payload = await apiRequest<unknown>('/api/backup/export');
            const blob = new Blob([JSON.stringify(payload, null, 2)], {
              type: 'application/json',
            });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `mytime-backup-${new Date().toISOString().slice(0, 10)}.json`;
            a.click();
            URL.revokeObjectURL(url);
          }}
          onRestoreBackup={async (rawText) => {
            await apiRequest('/api/backup/restore', {
              method: 'POST',
              body: JSON.stringify({ raw: rawText }),
            });
            await refreshDashboard();
          }}
          onLogout={handleLogout}
        />
      )}

      <ReminderModal
        isOpen={modalOpen}
        initialReminder={editingReminder}
        categories={data.categories}
        defaultTimezone={tz}
        defaultAdvanceMinutes={data.appSettings?.default_advance_minutes ?? 10}
        defaultPriority={data.appSettings?.default_priority || 'medium'}
        defaultSound={data.appSettings?.default_sound || 'default'}
        language={language}
        onClose={() => setModalOpen(false)}
        onSave={handleSaveReminder}
      />
    </Layout>
  );
}

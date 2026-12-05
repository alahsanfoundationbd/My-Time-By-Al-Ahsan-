export type LanguageCode = 'bn' | 'en';
export type PriorityLevel = 'low' | 'medium' | 'high';
export type RepeatType = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
export type RepeatUnit = 'days' | 'weeks' | 'months' | 'years';
export type ReminderStatus = 'pending' | 'completed' | 'snoozed' | 'cancelled';
export type DeliveryStatus = 'Pending' | 'Processing' | 'Sent' | 'Failed' | 'Expired' | 'Cancelled';
export type RecoveryPolicy = 'send_within_window' | 'skip_if_stale' | 'reschedule_next';
export type SoundPreference = 'default' | 'chime' | 'bell' | 'silent';
export type PrayerName = 'Fajr' | 'Dhuhr' | 'Asr' | 'Maghrib' | 'Isha';
export type HabitFrequency = 'daily' | 'weekly' | 'monthly';

export interface Profile {
  id: string;
  email: string;
  full_name: string;
  role: 'owner' | 'user';
  avatar_url?: string | null;
  timezone: string;
  language: LanguageCode;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: string;
  owner_id: string;
  name: string;
  name_bn?: string;
  icon: string;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

export interface Reminder {
  id: string;
  owner_id: string;
  category_id: string | null;
  title: string;
  description: string;
  category_name: string;
  priority: PriorityLevel;
  due_date: string; // YYYY-MM-DD in reminder's timezone
  due_time: string; // HH:mm
  timezone: string;
  due_at_utc: string; // ISO UTC timestamp
  repeat_type: RepeatType;
  repeat_interval: number;
  repeat_unit: RepeatUnit;
  repeat_weekdays: number[]; // 0=Sun..6=Sat
  advance_minutes: number[]; // e.g., [0, 10, 60]
  sound_preference: SoundPreference;
  is_enabled: boolean;
  status: ReminderStatus;
  snoozed_until_utc: string | null;
  completed_at: string | null;
  recovery_policy: RecoveryPolicy;
  recovery_window_minutes: number;
  notes?: string;
  archived_at?: string | null;
  created_at: string;
  updated_at: string;
}

export type TaskStatus = 'todo' | 'in_progress' | 'done';

export interface Task {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  category_name: string;
  priority: PriorityLevel;
  status: TaskStatus;
  progress: number;
  due_date: string | null;
  is_important: boolean;
  completed_at: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface ReminderSchedule {
  id: string;
  owner_id: string;
  reminder_id: string;
  offset_minutes: number;
  scheduled_at_utc: string;
  idempotency_key: string;
  delivery_identifier: string;
  status: DeliveryStatus;
  retry_count: number;
  max_retries: number;
  last_error: string | null;
  claimed_at: string | null;
  sent_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationSubscription {
  id: string;
  owner_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  device_label: string;
  user_agent: string;
  is_active: boolean;
  last_success_at: string | null;
  last_failure_at: string | null;
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
}

export interface NotificationLog {
  id: string;
  owner_id: string;
  reminder_id: string | null;
  schedule_id: string | null;
  subscription_id: string | null;
  delivery_identifier: string;
  idempotency_key: string | null;
  title: string;
  message: string;
  scheduled_time_utc: string;
  delivery_status: DeliveryStatus;
  provider_accepted: boolean;
  http_status: number | null;
  error_info: string | null;
  retry_attempt: number;
  displayed_at?: string | null;
  clicked_at?: string | null;
  log_kind?: string;
  created_at: string;
  updated_at: string;
}

export interface PrayerSettings {
  id: string;
  owner_id: string;
  fajr_time: string;
  fajr_jamaat: string;
  dhuhr_time: string;
  dhuhr_jamaat: string;
  asr_time: string;
  asr_jamaat: string;
  maghrib_time: string;
  maghrib_jamaat: string;
  isha_time: string;
  isha_jamaat: string;
  fajr_enabled: boolean;
  dhuhr_enabled: boolean;
  asr_enabled: boolean;
  maghrib_enabled: boolean;
  isha_enabled: boolean;
  advance_minutes: number;
  created_at: string;
  updated_at: string;
}

export interface PrayerTimeLog {
  id: string;
  owner_id: string;
  prayer_date: string; // YYYY-MM-DD
  prayer_name: PrayerName;
  azan_time: string;
  jamaat_time: string;
  completed: boolean;
  completed_at: string | null;
  notes: string;
  created_at: string;
  updated_at: string;
}

export interface Habit {
  id: string;
  owner_id: string;
  title: string;
  frequency: HabitFrequency;
  target_time: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface HabitLog {
  id: string;
  owner_id: string;
  habit_id: string;
  log_date: string; // YYYY-MM-DD
  completed: boolean;
  created_at: string;
  updated_at: string;
}

export interface AppSettings {
  id: string;
  owner_id: string;
  notifications_enabled: boolean;
  sound_enabled: boolean;
  default_sound: SoundPreference;
  default_advance_minutes: number;
  default_priority: PriorityLevel;
  timezone: string;
  language: LanguageCode;
  created_at: string;
  updated_at: string;
}

export interface MyTimeBackupPayload {
  version: '1.0';
  exported_at: string;
  app: 'MyTime';
  profile: Partial<Profile>;
  categories: Category[];
  reminders: Reminder[];
  prayer_settings: PrayerSettings | null;
  prayer_times: PrayerTimeLog[];
  habits: Habit[];
  habit_logs: HabitLog[];
  app_settings: AppSettings | null;
}

export interface SystemCapabilities {
  supabaseConfigured: boolean;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  vapidConfigured: boolean;
  vapidPublicKey: string | null;
  cronConfigured: boolean;
  storageMode: 'supabase' | 'local';
}

export type OverviewTargetTab =
  | 'dashboard'
  | 'reminders'
  | 'prayer'
  | 'calendar'
  | 'notifications'
  | 'settings'
  | 'admin'
  | 'tasks'
  | 'analytics';

export interface OverviewSlide {
  id: string;
  owner_id: string;
  title: string;
  description: string;
  image_url: string | null;
  cta_label: string;
  cta_tab: OverviewTargetTab;
  cta_url?: string | null;
  is_enabled: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface OverviewSettings {
  id: string;
  owner_id: string;
  rotation_interval_seconds: number;
  auto_play: boolean;
  show_metrics_overlay: boolean;
  initialized?: boolean;
  dashboard_widgets?: Record<string, boolean>;
  widget_order?: string[];
  show_overview?: boolean;
  announcement_text?: string;
  announcement_enabled?: boolean;
  created_at: string;
  updated_at: string;
}

export interface OverviewPayload {
  publishedSlides: OverviewSlide[];
  allSlides: OverviewSlide[];
  settings: OverviewSettings;
  canManage: boolean;
}

export interface NotificationDiagnostics {
  storageMode: 'supabase' | 'local';
  vapidConfigured: boolean;
  cronConfigured: boolean;
  activeSubscriptionsCount: number;
  pendingSchedulesCount: number;
  processingSchedulesCount: number;
  failedSchedulesCount: number;
  sentLast24hCount: number;
  recentFailures: Array<{
    id: string;
    title: string;
    error_info: string | null;
    created_at: string;
  }>;
}


export interface SchedulerHealth {
  job: { jobid: number; jobname: string; schedule: string; active: boolean } | null;
  recent_runs: Array<{ status: string; start_time: string; end_time: string | null }>;
  recent_http: Array<{ status_code: number | null; created: string; timed_out: boolean | null }>;
}

export interface AdminNotificationOverview {
  storageMode: 'supabase' | 'local';
  vapidConfigured: boolean;
  cronConfigured: boolean;
  scheduler: SchedulerHealth | null;
  schedulerError: string | null;
  totals: {
    users: number;
    activeSubscriptions: number;
    inactiveSubscriptions: number;
    pending: number;
    processing: number;
    failed: number;
    failedRetryable: number;
    sentToPushService24h: number;
    displayedOnDevice24h: number;
    expired24h: number;
  };
  subscriptions: Array<{
    id: string;
    owner_id: string;
    owner_email: string | null;
    device_label: string;
    endpoint_host: string;
    is_active: boolean;
    last_success_at: string | null;
    last_failure_at: string | null;
    failure_reason: string | null;
    created_at: string;
  }>;
  logs: Array<NotificationLog & { owner_email: string | null }>;
}

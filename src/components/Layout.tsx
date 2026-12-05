import React, { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarDays,
  ChevronDown,
  Download,
  BarChart3,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  LogOut,
  Menu,
  Moon,
  MoreHorizontal,
  Plus,
  Settings,
  SlidersHorizontal,
  WifiOff,
  X,
} from 'lucide-react';
import type { LanguageCode } from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export type ActiveTab =
  | 'dashboard'
  | 'reminders'
  | 'prayer'
  | 'calendar'
  | 'notifications'
  | 'settings'
  | 'admin'
  | 'tasks'
  | 'analytics';

interface LayoutProps {
  activeTab: ActiveTab;
  onTabChange: (tab: ActiveTab) => void;
  onNewReminder: () => void;
  onLogout: () => void;
  language: LanguageCode;
  ownerName: string;
  userEmail?: string;
  userAvatar?: string | null;
  canManageAdmin?: boolean;
  children: React.ReactNode;
}

type NavItem = {
  id: ActiveTab;
  label: string;
  shortLabel: string;
  icon: React.ComponentType<{ className?: string }>;
};

const LOGO_SRC = '/pwa-192x192.png';

/** Brand block on top of the menu, the same blue header the portal uses. */
const MenuBrand: React.FC<{ appName: string; subtitle: string; right?: React.ReactNode }> = ({
  appName,
  subtitle,
  right,
}) => (
  <div className="mb-3 flex items-center gap-3 rounded-xl bg-primary px-3 py-3 text-white shadow-sm">
    <img
      src={LOGO_SRC}
      alt=""
      className="h-10 w-10 shrink-0 rounded-lg bg-white object-contain p-1"
    />
    <div className="min-w-0 flex-1">
      <p className="truncate text-sm font-bold leading-tight">{appName}</p>
      <p className="truncate text-xs leading-tight opacity-90">{subtitle}</p>
    </div>
    {right}
  </div>
);

const Avatar: React.FC<{ name: string; src?: string | null; size?: string }> = ({
  name,
  src,
  size = 'h-9 w-9',
}) =>
  src ? (
    <img
      src={src}
      alt={name}
      referrerPolicy="no-referrer"
      className={`${size} shrink-0 rounded-full object-cover`}
    />
  ) : (
    <span
      className={`${size} flex shrink-0 items-center justify-center rounded-full bg-primary text-sm font-bold text-white`}
    >
      {(name || 'U').charAt(0).toUpperCase()}
    </span>
  );

export const Layout: React.FC<LayoutProps> = ({
  activeTab,
  onTabChange,
  onNewReminder,
  onLogout,
  language,
  ownerName,
  userEmail,
  userAvatar,
  canManageAdmin = false,
  children,
}) => {
  const t = TRANSLATIONS[language];
  const bn = language === 'bn';
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showIosGuide, setShowIosGuide] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  const navItems: NavItem[] = [
    { id: 'dashboard', label: t.navDashboard, shortLabel: bn ? 'হোম' : 'Home', icon: LayoutDashboard },
    { id: 'reminders', label: t.navReminders, shortLabel: t.navReminders, icon: ListChecks },
    { id: 'tasks', label: bn ? 'টাস্ক' : 'Tasks', shortLabel: bn ? 'টাস্ক' : 'Tasks', icon: ListTodo },
    { id: 'prayer', label: t.navPrayer, shortLabel: bn ? 'নামাজ' : 'Prayer', icon: Moon },
    { id: 'calendar', label: t.navCalendar, shortLabel: bn ? 'ক্যালেন্ডার' : 'Calendar', icon: CalendarDays },
    { id: 'notifications', label: t.navNotifications, shortLabel: bn ? 'অ্যালার্ট' : 'Alerts', icon: Bell },
    {
      id: 'analytics',
      label: bn ? 'রিপোর্ট ও বিশ্লেষণ' : 'Analytics & Reports',
      shortLabel: bn ? 'রিপোর্ট' : 'Reports',
      icon: BarChart3,
    },
    ...(canManageAdmin
      ? [
          {
            id: 'admin' as ActiveTab,
            label: t.navAdmin,
            shortLabel: bn ? 'অ্যাডমিন' : 'Admin',
            icon: SlidersHorizontal,
          },
        ]
      : []),
    { id: 'settings', label: t.navSettings, shortLabel: t.navSettings, icon: Settings },
  ];
  const byId = (id: ActiveTab) => navItems.find((n) => n.id === id);
  const groups: Array<{ title: string; ids: ActiveTab[] }> = [
    { title: bn ? 'প্রধান' : 'Main', ids: ['dashboard', 'reminders', 'tasks'] },
    { title: bn ? 'ইবাদত ও পরিকল্পনা' : 'Worship & planning', ids: ['prayer', 'calendar'] },
    { title: bn ? 'আরও' : 'More', ids: ['notifications', 'analytics', 'admin', 'settings'] },
  ];

  const MOBILE_PRIMARY: ActiveTab[] = ['dashboard', 'reminders', 'tasks', 'calendar'];
  const mobileTabs = navItems.filter((n) => MOBILE_PRIMARY.includes(n.id));
  const moreActive = !MOBILE_PRIMARY.includes(activeTab);
  const current = byId(activeTab) || navItems[0];
  const CurrentIcon = current.icon;
  const subtitle = bn ? 'স্মার্ট রিমাইন্ডার ও লাইফ প্ল্যানার' : 'Smart reminder & life planner';

  const go = (id: ActiveTab) => {
    onTabChange(id);
    setDrawerOpen(false);
    setProfileOpen(false);
  };

  // Close the profile menu on outside click, and overlays on Escape.
  useEffect(() => {
    if (!profileOpen) return;
    const onDown = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) setProfileOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [profileOpen]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDrawerOpen(false);
        setProfileOpen(false);
        setShowIosGuide(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  useEffect(() => {
    document.body.style.overflow = drawerOpen ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [drawerOpen]);

  const SideMenu: React.FC<{ testIdPrefix?: string }> = ({ testIdPrefix = 'drawer-nav' }) => (
    <nav aria-label="Primary Navigation" className="space-y-0.5">
      {groups.map((g, gi) => {
        const items = g.ids.map(byId).filter((n): n is NavItem => Boolean(n));
        if (!items.length) return null;
        return (
          <div key={g.title} className={gi === 0 ? '' : 'pt-2'}>
            <p className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-gray-400">
              {g.title}
            </p>
            {items.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`${testIdPrefix}-${item.id}`}
                  onClick={() => go(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm font-medium transition-colors ${
                    isActive
                      ? 'bg-primary text-white shadow-sm'
                      : 'text-gray-700 hover:bg-gray-100'
                  }`}
                >
                  <Icon className={`h-4 w-4 shrink-0 ${isActive ? 'text-white' : 'text-primary'}`} />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </div>
        );
      })}
    </nav>
  );

  const installButton =
    !isInstalled && (isInstallable || isIOS) ? (
      <button
        type="button"
        onClick={isInstallable ? install : () => setShowIosGuide(true)}
        className="flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-semibold text-gray-700 transition hover:bg-gray-50"
      >
        <Download className="h-4 w-4 text-primary" aria-hidden="true" />
        <span className="hidden sm:inline">{t.installApp}</span>
      </button>
    ) : null;

  return (
    <div className="flex min-h-screen flex-col overflow-x-hidden bg-slate-50 text-gray-800">
      {/* Floating top navbar, the portal's rounded white bar */}
      <header className="sticky top-0 z-30 bg-slate-50/85 pb-2 pt-2 backdrop-blur supports-[backdrop-filter]:bg-slate-50/70">
        <div className="mx-auto flex h-16 w-11/12 max-w-7xl items-center gap-2 rounded-2xl border border-gray-100 bg-white px-2 shadow-sm sm:px-4">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            aria-label={bn ? 'মেনু খুলুন' : 'Open menu'}
            aria-expanded={drawerOpen}
            aria-controls="app-drawer"
            className="flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-gray-700 transition hover:bg-gray-100 lg:hidden"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => go('dashboard')}
            className="flex min-w-0 cursor-pointer items-center gap-2.5 rounded-lg px-1 py-1"
          >
            <img src={LOGO_SRC} alt="" className="h-9 w-9 shrink-0 rounded-lg object-contain" />
            <span className="min-w-0 text-left">
              <span className="block truncate text-lg font-bold leading-tight tracking-tight text-gray-900">
                {t.appName}
              </span>
              <span className="hidden truncate text-[11px] leading-tight text-gray-500 sm:block">{subtitle}</span>
            </span>
          </button>

          <div className="ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
            {installButton}
            <button
              type="button"
              onClick={onNewReminder}
              aria-label={t.newReminder}
              className="flex min-h-[40px] cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-primary-hover sm:px-4 sm:text-sm"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span className="hidden min-[400px]:inline">{t.newReminder}</span>
            </button>
            <button
              type="button"
              onClick={() => go('notifications')}
              aria-label={t.navNotifications}
              className={`relative flex h-10 w-10 cursor-pointer items-center justify-center rounded-full transition ${
                activeTab === 'notifications' ? 'bg-blue-50 text-primary' : 'text-gray-600 hover:bg-gray-100'
              }`}
            >
              <Bell className="h-5 w-5" aria-hidden="true" />
            </button>

            <div className="relative" ref={profileRef}>
              <button
                type="button"
                onClick={() => setProfileOpen((v) => !v)}
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                className="flex cursor-pointer items-center gap-2 rounded-full p-0.5 transition hover:bg-gray-100 sm:pr-2"
              >
                <span className="rounded-full ring-2 ring-primary ring-offset-2 ring-offset-white">
                  <Avatar name={ownerName} src={userAvatar} />
                </span>
                <span className="hidden max-w-[120px] truncate text-sm font-semibold text-gray-700 md:block">
                  {(ownerName || '').split(' ')[0]}
                </span>
                <ChevronDown className="hidden h-4 w-4 text-gray-400 md:block" aria-hidden="true" />
              </button>
              {profileOpen && (
                <div
                  role="menu"
                  className="absolute right-0 z-50 mt-3 w-64 rounded-2xl border border-gray-100 bg-white p-2 shadow-lg"
                >
                  <div className="flex items-center gap-3 rounded-xl bg-slate-50 px-3 py-3">
                    <Avatar name={ownerName} src={userAvatar} size="h-10 w-10" />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-gray-900">{ownerName}</p>
                      {userEmail && <p className="truncate text-xs text-gray-500">{userEmail}</p>}
                    </div>
                  </div>
                  <div className="mt-1 space-y-0.5">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => go('settings')}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100"
                    >
                      <Settings className="h-4 w-4 text-primary" aria-hidden="true" />
                      {t.navSettings}
                    </button>
                    {canManageAdmin && (
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => go('admin')}
                        className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-gray-700 hover:bg-gray-100"
                      >
                        <SlidersHorizontal className="h-4 w-4 text-primary" aria-hidden="true" />
                        {t.navAdmin}
                      </button>
                    )}
                    <div className="my-1 border-t border-gray-100" />
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2 text-sm font-medium text-primary hover:bg-blue-50"
                    >
                      <LogOut className="h-4 w-4" aria-hidden="true" />
                      {t.logout}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {!isOnline && (
        <div className="mx-auto mt-1 w-11/12 max-w-7xl">
          <div
            role="status"
            className="flex items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-semibold text-blue-900"
          >
            <WifiOff className="h-4 w-4 text-primary" aria-hidden="true" />
            <span>{t.offlineNotice}</span>
          </div>
        </div>
      )}

      <div className="mx-auto w-11/12 max-w-7xl flex-1 py-4 lg:grid lg:grid-cols-[240px_minmax(0,1fr)] lg:gap-6">
        {/* Desktop sidebar card */}
        <aside className="hidden lg:block">
          <div className="sticky top-24 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
            <MenuBrand appName={t.appName} subtitle={subtitle} />
            <SideMenu testIdPrefix="nav" />
            <div className="mt-3 border-t border-gray-100 pt-3">
              <div className="flex items-center gap-2.5 px-1">
                <Avatar name={ownerName} src={userAvatar} size="h-8 w-8" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-gray-800">{ownerName}</div>
                  {userEmail && <div className="truncate text-[11px] text-gray-500">{userEmail}</div>}
                </div>
              </div>
              <button
                type="button"
                onClick={onLogout}
                className="mt-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
              >
                <LogOut className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t.logout}</span>
              </button>
            </div>
          </div>
        </aside>

        <main className="min-w-0 pb-24 lg:pb-4">
          {/* Page heading, like the portal's section header */}
          <div className="mb-4 flex items-center gap-3">
            <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-blue-50 text-primary">
              <CurrentIcon className="h-5 w-5" />
            </span>
            <div className="min-w-0">
              <h1 className="truncate text-xl font-bold text-gray-900 sm:text-2xl">{current.label}</h1>
            </div>
          </div>
          <div key={activeTab} className="mt-page-enter">
            {children}
          </div>
        </main>
      </div>

      {/* Footer in the portal's brand-blue card */}
      <footer className="mx-auto mb-24 mt-4 w-11/12 max-w-7xl rounded-2xl bg-primary p-6 text-white shadow-lg md:p-8 lg:mb-6">
        <div className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
          <div className="max-w-sm space-y-3">
            <div className="flex items-center gap-3">
              <img src={LOGO_SRC} alt="" className="h-9 w-9 rounded-lg bg-white object-contain p-1" />
              <p className="text-2xl font-bold tracking-tight">{t.appName}</p>
            </div>
            <p className="text-sm leading-relaxed text-blue-50">
              {bn
                ? 'রিমাইন্ডার, নামাজের সময়সূচি, টাস্ক, অভ্যাস ও নোটিফিকেশন, সব এক জায়গায়।'
                : 'Reminders, prayer schedule, tasks, habits and notifications, all in one place.'}
            </p>
          </div>
          <div className="space-y-2">
            <p className="text-sm font-bold uppercase tracking-wider">{bn ? 'দ্রুত লিংক' : 'Quick links'}</p>
            <ul className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm text-blue-50">
              {navItems
                .filter((n) => n.id !== 'admin')
                .map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => go(n.id)} className="cursor-pointer text-left hover:underline">
                      {n.label}
                    </button>
                  </li>
                ))}
            </ul>
          </div>
        </div>
        <div className="my-5 border-t border-white/20" />
        <p className="text-center text-xs text-blue-100 md:text-left">
          {bn ? 'কপিরাইট © ২০২৬ · সর্বস্বত্ব সংরক্ষিত · MyTime, আল-আহসান' : 'Copyright © 2026 · All rights reserved · MyTime by Al-Ahsan'}
        </p>
      </footer>

      {/* Mobile bottom navigation, a floating white bar */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed inset-x-2 bottom-2 z-30 grid h-16 grid-cols-5 gap-1 rounded-2xl border border-gray-200 bg-white/95 p-1.5 shadow-lg backdrop-blur lg:hidden"
        style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => go(item.id)}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition ${
                isActive ? 'bg-primary text-white shadow-sm' : 'text-gray-600'
              }`}
            >
              <Icon className={`h-5 w-5 ${isActive ? 'text-white' : 'text-primary'}`} />
              <span className="max-w-[72px] truncate">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setDrawerOpen(true)}
          aria-expanded={drawerOpen}
          aria-controls="app-drawer"
          className={`flex cursor-pointer flex-col items-center justify-center gap-0.5 rounded-xl text-[10px] font-semibold transition ${
            moreActive ? 'bg-primary text-white shadow-sm' : 'text-gray-600'
          }`}
        >
          <MoreHorizontal className={`h-5 w-5 ${moreActive ? 'text-white' : 'text-primary'}`} aria-hidden="true" />
          <span>{bn ? 'আরও' : 'More'}</span>
        </button>
      </nav>

      {/* Mobile drawer: the same branded menu as the desktop sidebar */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" id="app-drawer">
          <button
            type="button"
            aria-label={bn ? 'মেনু বন্ধ' : 'Close menu'}
            className="absolute inset-0 cursor-default bg-black/40"
            onClick={() => setDrawerOpen(false)}
          />
          <div className="mt-drawer-enter absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col overflow-y-auto bg-white p-3 shadow-xl">
            <MenuBrand
              appName={t.appName}
              subtitle={subtitle}
              right={
                <button
                  type="button"
                  className="cursor-pointer rounded-md p-1 hover:bg-white/20"
                  aria-label={bn ? 'বন্ধ' : 'Close'}
                  onClick={() => setDrawerOpen(false)}
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              }
            />
            <SideMenu />
            <div className="mt-auto border-t border-gray-100 pt-3">
              <div className="flex items-center gap-2.5 px-1">
                <Avatar name={ownerName} src={userAvatar} size="h-8 w-8" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-gray-800">{ownerName}</div>
                  {userEmail && <div className="truncate text-[11px] text-gray-500">{userEmail}</div>}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setDrawerOpen(false);
                  onLogout();
                }}
                className="mt-3 flex w-full cursor-pointer items-center justify-center gap-2 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                <LogOut className="h-4 w-4 text-primary" aria-hidden="true" />
                <span>{t.logout}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* iOS Safari install guide */}
      {showIosGuide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setShowIosGuide(false)}
        >
          <div
            className="w-full max-w-sm space-y-4 rounded-2xl border border-gray-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-3">
              <img src={LOGO_SRC} alt="" className="h-10 w-10 rounded-lg" />
              <h2 className="text-lg font-bold text-gray-900">{t.pwaInstallGuide}</h2>
            </div>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-gray-700">
              <li>Safari-এর নিচের Share আইকনে ট্যাপ করুন।</li>
              <li>স্ক্রল করে &quot;Add to Home Screen&quot; নির্বাচন করুন।</li>
              <li>হোম স্ক্রিন থেকে অ্যাপটি খুলে Push Notification চালু করুন।</li>
            </ol>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full cursor-pointer rounded-lg bg-primary py-2.5 text-sm font-semibold text-white transition hover:bg-primary-hover"
            >
              {t.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

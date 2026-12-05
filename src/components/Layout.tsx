import React, { useState } from 'react';
import {
  Bell,
  CalendarDays,
  Clock,
  Download,
  BarChart3,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  MoreHorizontal,
  LogOut,
  Moon,
  Plus,
  Settings,
  SlidersHorizontal,
  WifiOff,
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
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const isOnline = useOnlineStatus();
  const [showIosGuide, setShowIosGuide] = useState(false);

  const navItems: Array<{
    id: ActiveTab;
    label: string;
    shortLabel: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'dashboard', label: t.navDashboard, shortLabel: language === 'bn' ? 'হোম' : 'Home', icon: LayoutDashboard },
    { id: 'reminders', label: t.navReminders, shortLabel: t.navReminders, icon: ListChecks },
    { id: 'tasks', label: language === 'bn' ? 'টাস্ক' : 'Tasks', shortLabel: language === 'bn' ? 'টাস্ক' : 'Tasks', icon: ListTodo },
    { id: 'prayer', label: t.navPrayer, shortLabel: language === 'bn' ? 'নামাজ' : 'Prayer', icon: Moon },
    { id: 'calendar', label: t.navCalendar, shortLabel: language === 'bn' ? 'ক্যালেন্ডার' : 'Calendar', icon: CalendarDays },
    { id: 'notifications', label: t.navNotifications, shortLabel: language === 'bn' ? 'অ্যালার্ট' : 'Alerts', icon: Bell },
    { id: 'analytics', label: language === 'bn' ? 'রিপোর্ট ও বিশ্লেষণ' : 'Analytics & Reports', shortLabel: language === 'bn' ? 'রিপোর্ট' : 'Reports', icon: BarChart3 },
    ...(canManageAdmin
      ? [
          {
            id: 'admin' as ActiveTab,
            label: t.navAdmin,
            shortLabel: language === 'bn' ? 'অ্যাডমিন' : 'Admin',
            icon: SlidersHorizontal,
          },
        ]
      : []),
    { id: 'settings', label: t.navSettings, shortLabel: t.navSettings, icon: Settings },
  ];

  const MOBILE_PRIMARY: ActiveTab[] = ['dashboard', 'reminders', 'tasks', 'calendar'];
  const mobileTabs = navItems.filter((n) => MOBILE_PRIMARY.includes(n.id));
  const mobileMore = navItems.filter((n) => !MOBILE_PRIMARY.includes(n.id));
  const [moreOpen, setMoreOpen] = useState(false);
  const moreActive = mobileMore.some((n) => n.id === activeTab);

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#000000] flex flex-col lg:flex-row overflow-x-hidden">
      {/* Desktop Left Sidebar */}
      <aside className="hidden lg:flex lg:w-64 lg:flex-col lg:fixed lg:inset-y-0 border-r border-[#4A90E2] bg-[#FFFFFF] p-5 justify-between">
        <div>
          <div className="flex items-center gap-3 pb-5 mb-5 border-b border-[#4A90E2]">
            <Clock className="w-7 h-7 text-[#4A90E2] shrink-0" aria-hidden="true" />
            <span className="text-xl font-bold text-[#000000] whitespace-nowrap">
              {t.appName}
            </span>
          </div>

          <nav aria-label="Primary Navigation" className="space-y-1.5">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-testid={`nav-${item.id}`}
                  onClick={() => onTabChange(item.id)}
                  aria-current={isActive ? 'page' : undefined}
                  className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors cursor-pointer whitespace-nowrap ${
                    isActive
                      ? 'bg-[#4A90E2] text-[#FFFFFF]'
                      : 'bg-[#FFFFFF] text-[#000000] border border-transparent hover:border-[#4A90E2]'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive ? 'text-[#FFFFFF]' : 'text-[#4A90E2]'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>

        <div className="pt-4 border-t border-[#4A90E2] space-y-3">
          <div className="flex items-center gap-2.5">
            {userAvatar ? (
              <img
                src={userAvatar}
                alt={ownerName}
                referrerPolicy="no-referrer"
                className="w-8 h-8 rounded-full border border-[#4A90E2] object-cover shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-[#4A90E2] text-[#FFFFFF] flex items-center justify-center text-xs font-bold shrink-0">
                {(ownerName || 'U').charAt(0).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-[#000000] truncate">
                {ownerName}
              </div>
              {userEmail && (
                <div className="text-[11px] text-[#000000]/70 truncate">
                  {userEmail}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm font-medium cursor-pointer"
          >
            <LogOut className="w-4 h-4 text-[#4A90E2]" aria-hidden="true" />
            <span>{t.logout}</span>
          </button>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 lg:pl-64 flex flex-col min-h-screen min-w-0">
        {/* Top Header Bar */}
        <header className="sticky top-0 z-30 h-14 bg-[#FFFFFF] border-b border-[#4A90E2] px-4 lg:px-8 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <Clock className="w-5 h-5 text-[#4A90E2] lg:hidden shrink-0" aria-hidden="true" />
            <span className="text-base font-bold text-[#000000] truncate">
              {navItems.find((n) => n.id === activeTab)?.label || t.appName}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {!isInstalled && isInstallable && (
              <button
                type="button"
                onClick={install}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                <span className="hidden sm:inline">{t.installApp}</span>
              </button>
            )}

            {!isInstalled && !isInstallable && isIOS && (
              <button
                type="button"
                onClick={() => setShowIosGuide(true)}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-[#4A90E2]" aria-hidden="true" />
                <span className="hidden sm:inline">{t.installApp}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onNewReminder}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-xs lg:text-sm font-semibold cursor-pointer whitespace-nowrap min-h-[40px]"
            >
              <Plus className="w-4 h-4 text-[#FFFFFF]" aria-hidden="true" />
              <span>{t.newReminder}</span>
            </button>

            {canManageAdmin && (
              <button
                type="button"
                onClick={() => onTabChange('admin')}
                aria-label={t.navAdmin}
                className={`lg:hidden p-2 rounded-xl border border-[#4A90E2] min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer ${
                  activeTab === 'admin'
                    ? 'bg-[#4A90E2] text-[#FFFFFF]'
                    : 'bg-[#FFFFFF] text-[#4A90E2]'
                }`}
              >
                <SlidersHorizontal className="w-4 h-4" aria-hidden="true" />
              </button>
            )}

            <button
              type="button"
              onClick={() => onTabChange('settings')}
              aria-label={t.navSettings}
              className={`lg:hidden p-2 rounded-xl border border-[#4A90E2] min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer ${
                activeTab === 'settings'
                  ? 'bg-[#4A90E2] text-[#FFFFFF]'
                  : 'bg-[#FFFFFF] text-[#4A90E2]'
              }`}
            >
              <Settings className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
        </header>

        {!isOnline && (
          <div
            role="status"
            className="bg-[#4A90E2] text-[#FFFFFF] px-4 py-2 text-xs font-semibold flex items-center justify-center gap-2"
          >
            <WifiOff className="w-4 h-4 text-[#FFFFFF]" aria-hidden="true" />
            <span>{t.offlineNotice}</span>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-8 pb-24 lg:pb-10 max-w-7xl w-full mx-auto min-w-0">
          {children}
        </main>
      </div>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-30 h-14 bg-[#FFFFFF] border-t border-[#4A90E2] grid grid-cols-5 pb-[env(safe-area-inset-bottom)]"
      >
        {mobileTabs.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onTabChange(item.id)}
              aria-label={item.label}
              aria-current={isActive ? 'page' : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
                isActive
                  ? 'bg-[#4A90E2] text-[#FFFFFF]'
                  : 'bg-[#FFFFFF] text-[#000000]'
              }`}
            >
              <Icon
                className={`w-4 h-4 ${
                  isActive ? 'text-[#FFFFFF]' : 'text-[#4A90E2]'
                }`}
              />
              <span className="truncate max-w-[72px]">{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMoreOpen((v) => !v)}
          aria-expanded={moreOpen}
          aria-controls="mobile-more-menu"
          className={`flex flex-col items-center justify-center gap-0.5 text-[10px] font-semibold cursor-pointer ${
            moreActive || moreOpen ? 'bg-[#4A90E2] text-[#FFFFFF]' : 'bg-[#FFFFFF] text-[#000000]'
          }`}
        >
          <MoreHorizontal className={`w-4 h-4 ${moreActive || moreOpen ? 'text-[#FFFFFF]' : 'text-[#4A90E2]'}`} aria-hidden="true" />
          <span>{language === 'bn' ? 'আরও' : 'More'}</span>
        </button>
      </nav>

      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-40" onClick={() => setMoreOpen(false)}>
          <div
            id="mobile-more-menu"
            role="menu"
            className="absolute bottom-16 right-2 left-2 rounded-2xl border-2 border-[#4A90E2] bg-[#FFFFFF] p-2 grid grid-cols-3 gap-2 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            {mobileMore.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onTabChange(item.id);
                    setMoreOpen(false);
                  }}
                  className={`flex flex-col items-center gap-1 rounded-xl py-3 text-xs font-semibold cursor-pointer ${
                    isActive ? 'bg-[#4A90E2] text-[#FFFFFF]' : 'bg-[#FFFFFF] text-[#000000] border border-[#4A90E2]'
                  }`}
                >
                  <Icon className={`w-5 h-5 ${isActive ? 'text-[#FFFFFF]' : 'text-[#4A90E2]'}`} />
                  {item.shortLabel}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* iOS Safari Install Guide Modal */}
      {showIosGuide && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-[#FFFFFF]/90 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-sm border-2 border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-6 space-y-4">
            <h2 className="text-lg font-bold text-[#000000]">
              {t.pwaInstallGuide}
            </h2>
            <p className="text-sm text-[#000000] leading-relaxed">
              1. Safari-এর নিচের Share আইকনে ট্যাপ করুন।
              <br />
              2. স্ক্রল করে &quot;Add to Home Screen&quot; নির্বাচন করুন।
              <br />
              3. হোম স্ক্রিন থেকে অ্যাপটি খুলে Push Notification চালু করুন।
            </p>
            <button
              type="button"
              onClick={() => setShowIosGuide(false)}
              className="w-full py-2.5 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold cursor-pointer"
            >
              {t.cancel}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

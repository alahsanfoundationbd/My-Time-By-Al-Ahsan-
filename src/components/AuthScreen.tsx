import React, { useState } from 'react';
import { Bell, CalendarDays, Lock, Moon, ShieldCheck, UserPlus, KeyRound } from 'lucide-react';
import type { LanguageCode, Profile } from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';
import {
  apiRequest,
  getBrowserSupabaseClient,
  sendPasswordResetEmail,
  setMemoryAuthToken,
  signInWithGitHub,
} from '../utils/api';

interface AuthStatus {
  supabaseConfigured: boolean;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
  githubOAuthSupported?: boolean;
  ownerClaimed: boolean;
  envOwnerConfigured: boolean;
}

interface AuthScreenProps {
  authStatus: AuthStatus;
  language: LanguageCode;
  sessionNotice?: string | null;
  onLanguageChange: (lang: LanguageCode) => void;
  onAuthenticated: (profile?: Profile | null) => Promise<void>;
}

type AuthMode = 'signin' | 'signup' | 'forgot';

export const AuthScreen: React.FC<AuthScreenProps> = ({
  authStatus,
  language,
  sessionNotice,
  onLanguageChange,
  onAuthenticated,
}) => {
  const t = TRANSLATIONS[language];
  const [mode, setMode] = useState<AuthMode>('signin');

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [githubBusy, setGithubBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successNotice, setSuccessNotice] = useState<string | null>(null);

  const handleGitHubLogin = async () => {
    setError(null);
    setSuccessNotice(null);
    setGithubBusy(true);

    try {
      if (!authStatus.supabaseConfigured) {
        throw new Error(
          language === 'bn'
            ? 'GitHub OAuth ব্যবহারের জন্য Supabase কনফিগারেশন প্রয়োজন। লোকাল মোডে ইমেইল লগইন করুন।'
            : 'Supabase configuration is required for GitHub OAuth. Use email login in local mode.'
        );
      }
      const res = await signInWithGitHub();
      if (res.error) {
        throw new Error(res.error);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'GitHub OAuth login failed.');
      setGithubBusy(false);
    }
  };

  const handleForgotPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      setError(language === 'bn' ? 'দয়া করে আপনার ইমেইল প্রদান করুন।' : 'Please provide your email address.');
      return;
    }
    setError(null);
    setSuccessNotice(null);
    setSubmitting(true);
    try {
      const res = await sendPasswordResetEmail(email.trim());
      setSuccessNotice(res.message || t.resetSentSuccess);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send password reset email.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessNotice(null);
    setSubmitting(true);

    try {
      const cleanEmail = email.trim().toLowerCase();
      const cleanPass = password;

      if (mode === 'signup') {
        const res = await apiRequest<{
          token?: string;
          refreshToken?: string;
          profile?: Profile | null;
          requiresConfirmation?: boolean;
          message?: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({
            full_name: fullName.trim() || cleanEmail.split('@')[0],
            email: cleanEmail,
            password: cleanPass,
          }),
        });

        if (res.requiresConfirmation) {
          setSuccessNotice(
            res.message ||
              (language === 'bn'
                ? 'অ্যাকাউন্ট তৈরি হয়েছে! অনুগ্রহ করে আপনার ইমেইল ইনবক্স চেক করে ইমেইল নিশ্চিত করুন।'
                : 'Account created! Please check your email to verify your address.')
          );
          setMode('signin');
          return;
        }

        if (res.token) {
          setMemoryAuthToken(res.token);
          if (authStatus.supabaseConfigured && res.refreshToken) {
            const sb = getBrowserSupabaseClient(
              authStatus.supabaseUrl,
              authStatus.supabaseAnonKey
            );
            if (sb) {
              await sb.auth
                .setSession({
                  access_token: res.token,
                  refresh_token: res.refreshToken,
                })
                .catch(() => {});
            }
          }
          await onAuthenticated(res.profile);
          return;
        }
      }

      // Default: Sign In
      if (authStatus.supabaseConfigured) {
        const sb = getBrowserSupabaseClient(
          authStatus.supabaseUrl,
          authStatus.supabaseAnonKey
        );
        if (sb && !authStatus.envOwnerConfigured) {
          const { data, error: sbErr } = await sb.auth.signInWithPassword({
            email: cleanEmail,
            password: cleanPass,
          });
          if (!sbErr && data.session?.access_token) {
            setMemoryAuthToken(data.session.access_token);
            await onAuthenticated(null);
            return;
          }
          throw new Error(sbErr?.message || 'Sign in failed.');
        }

        const res = await apiRequest<{
          token: string;
          refreshToken?: string;
          profile: Profile | null;
        }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPass,
          }),
        });
        if (sb && res.refreshToken) {
          await sb.auth
            .setSession({
              access_token: res.token,
              refresh_token: res.refreshToken,
            })
            .catch(() => {});
        }
        setMemoryAuthToken(res.token);
        await onAuthenticated(res.profile);
        return;
      }

      // Local / Preview mode
      const res = await apiRequest<{ token: string; profile: Profile }>(
        '/api/auth/login',
        {
          method: 'POST',
          body: JSON.stringify({
            email: cleanEmail,
            password: cleanPass,
          }),
        }
      );
      setMemoryAuthToken(res.token);
      await onAuthenticated(res.profile);
    } catch (err) {
      setMemoryAuthToken(null);
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const bnUi = language === 'bn';
  const features = bnUi
    ? [
        { icon: Bell, title: 'স্মার্ট রিমাইন্ডার', text: 'ব্রাউজার বন্ধ থাকলেও সময়মতো পুশ নোটিফিকেশন।' },
        { icon: Moon, title: 'নামাজের সময়সূচি', text: 'আজান ও জামাতের সময় ধরে রিমাইন্ডার।' },
        { icon: CalendarDays, title: 'টাস্ক, ক্যালেন্ডার ও অভ্যাস', text: 'দিনের পরিকল্পনা ও অগ্রগতি এক জায়গায়।' },
      ]
    : [
        { icon: Bell, title: 'Smart reminders', text: 'Push notifications on time, even when the browser is closed.' },
        { icon: Moon, title: 'Prayer schedule', text: 'Reminders that follow adhan and jamaat times.' },
        { icon: CalendarDays, title: 'Tasks, calendar & habits', text: 'Your day and your progress in one place.' },
      ];

  return (
    <div className="min-h-screen bg-slate-50 text-gray-800 flex flex-col">
      <header className="mx-auto mt-2 flex h-16 w-11/12 max-w-6xl items-center justify-between rounded-2xl border border-gray-100 bg-white px-3 shadow-sm sm:px-4">
        <div className="flex items-center gap-2.5">
          <img src="/pwa-192x192.png" alt="" className="h-9 w-9 rounded-lg object-contain" />
          <span className="text-xl font-bold text-gray-900 tracking-tight">
            {t.appName}
          </span>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-slate-50 p-1">
          <button
            type="button"
            onClick={() => onLanguageChange('bn')}
            aria-pressed={language === 'bn'}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              language === 'bn'
                ? 'bg-primary text-white shadow-sm'
                : 'text-gray-700 hover:bg-white'
            }`}
          >
            বাংলা
          </button>
          <button
            type="button"
            onClick={() => onLanguageChange('en')}
            aria-pressed={language === 'en'}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
              language === 'en'
                ? 'bg-primary text-white shadow-sm'
                : 'text-gray-700 hover:bg-white'
            }`}
          >
            English
          </button>
        </div>
      </header>

      <main className="mx-auto grid w-11/12 max-w-6xl flex-1 items-center gap-6 py-8 lg:grid-cols-2 lg:gap-10">
        <section className="mt-hero relative hidden overflow-hidden rounded-3xl p-8 text-white shadow-lg lg:block xl:p-10">
          <div aria-hidden="true" className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-white/10" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-10 h-56 w-56 rounded-full bg-white/5" />
          <div className="relative">
            <img src="/pwa-192x192.png" alt="" className="h-14 w-14 rounded-2xl bg-white object-contain p-1.5 shadow-sm" />
            <h2 className="mt-6 text-3xl font-bold leading-tight xl:text-4xl">{t.appName}</h2>
            <p className="mt-2 text-base opacity-90">
              {bnUi ? 'স্মার্ট রিমাইন্ডার ও লাইফ প্ল্যানার' : 'Smart reminder & life planner'}
            </p>
            <ul className="mt-8 space-y-4">
              {features.map(({ icon: Icon, title, text }) => (
                <li key={title} className="flex items-start gap-3 rounded-2xl bg-white/10 p-4 ring-1 ring-white/15">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-primary">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  <span>
                    <span className="block font-semibold">{title}</span>
                    <span className="block text-sm opacity-90">{text}</span>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <div className="mx-auto w-full max-w-md rounded-2xl border border-gray-200 bg-white p-6 shadow-sm sm:p-8">
          {/* Card Header */}
          <div className="flex items-center gap-3 mb-3">
            {mode === 'signup' ? (
              <UserPlus className="w-7 h-7 text-primary" aria-hidden="true" />
            ) : mode === 'forgot' ? (
              <KeyRound className="w-7 h-7 text-primary" aria-hidden="true" />
            ) : (
              <Lock className="w-7 h-7 text-primary" aria-hidden="true" />
            )}
            <h1 className="text-2xl font-bold text-primary text-balance">
              {mode === 'signup'
                ? t.signUpTab
                : mode === 'forgot'
                ? t.forgotPasswordTab
                : t.ownerLoginTitle}
            </h1>
          </div>

          <p className="text-sm text-gray-600 leading-relaxed mb-6">
            {mode === 'signup'
              ? t.ownerSetupSubtitle
              : mode === 'forgot'
              ? language === 'bn'
                ? 'আপনার নিবন্ধিত ইমেইল লিখুন, আমরা পাসওয়ার্ড রিসেট করার লিংক পাঠাবো।'
                : 'Enter your registered email and we will send you a reset link.'
              : t.ownerLoginSubtitle}
          </p>

          {/* Feedback Alerts */}
          {(error || sessionNotice) && (
            <div
              role="alert"
              className="mb-5 p-3 rounded-xl border border-red-200 bg-red-50 text-sm font-medium text-red-800"
            >
              {error || sessionNotice}
            </div>
          )}

          {successNotice && (
            <div
              role="status"
              className="mb-5 p-3 rounded-xl border border-blue-200 bg-blue-50 text-sm font-medium text-blue-900"
            >
              {successNotice}
            </div>
          )}

          {/* 1. Continue with GitHub Button */}
          {mode !== 'forgot' && (
            <div className="mb-6 space-y-4">
              <button
                type="button"
                onClick={handleGitHubLogin}
                disabled={githubBusy}
                className="w-full flex items-center justify-center gap-3 py-3 px-4 rounded-xl border border-gray-300 bg-white shadow-sm text-gray-800 hover:bg-gray-50 text-sm font-semibold min-h-[44px] cursor-pointer transition-colors disabled:opacity-60"
              >
                <svg
                  className="w-5 h-5 text-gray-800"
                  viewBox="0 0 24 24"
                  fill="currentColor"
                  aria-hidden="true"
                >
                  <path
                    fillRule="evenodd"
                    clipRule="evenodd"
                    d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"
                  />
                </svg>
                <span>{githubBusy ? '...' : t.continueWithGithub}</span>
              </button>

              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-gray-200" />
                <span className="text-xs text-gray-400">{t.orContinueWithEmail}</span>
                <div className="flex-1 h-px bg-gray-200" />
              </div>
            </div>
          )}

          {/* 2. Mode Selector Tabs */}
          <div className="flex items-center gap-1 p-1 mb-5 rounded-xl border border-gray-200 bg-slate-50">
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSuccessNotice(null);
                setMode('signin');
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'signin'
                  ? 'bg-primary text-white'
                  : 'bg-white text-gray-800'
              }`}
            >
              {t.signInTab}
            </button>
            <button
              type="button"
              onClick={() => {
                setError(null);
                setSuccessNotice(null);
                setMode('signup');
              }}
              className={`flex-1 py-1.5 text-xs font-semibold rounded-lg transition-colors cursor-pointer ${
                mode === 'signup'
                  ? 'bg-primary text-white'
                  : 'bg-white text-gray-800'
              }`}
            >
              {t.signUpTab}
            </button>
          </div>

          {/* 3. Authentication Forms */}
          {mode === 'forgot' ? (
            <form onSubmit={handleForgotPassword} className="space-y-4">
              <div>
                <label
                  htmlFor="auth-email-forgot"
                  className="block text-sm font-semibold text-gray-800 mb-1.5"
                >
                  {t.email}
                </label>
                <input
                  id="auth-email-forgot"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@example.com"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-xl bg-primary text-white text-sm font-semibold min-h-[44px] disabled:opacity-60 cursor-pointer transition hover:opacity-90"
              >
                {submitting ? '...' : t.forgotPasswordBtn}
              </button>

              <div className="text-center pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setError(null);
                    setSuccessNotice(null);
                    setMode('signin');
                  }}
                  className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                >
                  {t.backToLogin}
                </button>
              </div>
            </form>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'signup' && (
                <div>
                  <label
                    htmlFor="auth-fullname"
                    className="block text-sm font-semibold text-gray-800 mb-1.5"
                  >
                    {t.fullName}
                  </label>
                  <input
                    id="auth-fullname"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Your Name"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 text-sm"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="auth-email"
                  className="block text-sm font-semibold text-gray-800 mb-1.5"
                >
                  {t.email}
                </label>
                <input
                  id="auth-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="user@example.com"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 text-sm"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label
                    htmlFor="auth-password"
                    className="block text-sm font-semibold text-gray-800"
                  >
                    {t.password}
                  </label>
                  {mode === 'signin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError(null);
                        setSuccessNotice(null);
                        setMode('forgot');
                      }}
                      className="text-xs text-primary hover:underline cursor-pointer"
                    >
                      {t.forgotPasswordTab}
                    </button>
                  )}
                </div>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={mode === 'signup' ? 8 : 1}
                  autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg border border-gray-300 bg-white text-gray-800 text-sm"
                />
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="w-full py-3 px-4 rounded-xl bg-primary text-white text-sm font-semibold min-h-[44px] disabled:opacity-60 cursor-pointer transition hover:opacity-90"
              >
                {submitting
                  ? '...'
                  : mode === 'signup'
                  ? t.signUpTab
                  : t.loginBtn}
              </button>
            </form>
          )}
        </div>
      </main>

      <footer className="mx-auto mb-4 w-11/12 max-w-6xl rounded-2xl bg-primary px-6 py-4 text-center text-xs text-blue-50 shadow-lg">
        MyTime · Multi-User Cloud & Local Workspace · Asia/Dhaka Default
      </footer>
    </div>
  );
};

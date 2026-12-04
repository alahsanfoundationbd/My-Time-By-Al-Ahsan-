import React, { useState } from 'react';
import { Clock, Lock, ShieldCheck } from 'lucide-react';
import type { LanguageCode, Profile } from '../types/mytime';
import { TRANSLATIONS } from '../i18n/translations';
import { apiRequest, getBrowserSupabaseClient, setMemoryAuthToken } from '../utils/api';

interface AuthStatus {
  supabaseConfigured: boolean;
  supabaseUrl?: string | null;
  supabaseAnonKey?: string | null;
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

export const AuthScreen: React.FC<AuthScreenProps> = ({
  authStatus,
  language,
  sessionNotice,
  onLanguageChange,
  onAuthenticated,
}) => {
  const t = TRANSLATIONS[language];
  const isFirstRunClaim =
    !authStatus.supabaseConfigured &&
    !authStatus.envOwnerConfigured &&
    !authStatus.ownerClaimed;

  const [fullName, setFullName] = useState('Owner');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    try {
      if (authStatus.supabaseConfigured) {
        const sb = getBrowserSupabaseClient(
          authStatus.supabaseUrl,
          authStatus.supabaseAnonKey
        );
        if (sb && !authStatus.envOwnerConfigured) {
          const { data, error: sbErr } = await sb.auth.signInWithPassword({
            email: email.trim(),
            password,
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
            email: email.trim(),
            password,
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

      if (isFirstRunClaim) {
        const res = await apiRequest<{ token: string; profile: Profile }>(
          '/api/auth/claim',
          {
            method: 'POST',
            body: JSON.stringify({
              full_name: fullName.trim(),
              email: email.trim(),
              password,
            }),
          }
        );
        setMemoryAuthToken(res.token);
        await onAuthenticated(res.profile);
      } else {
        const res = await apiRequest<{ token: string; profile: Profile }>(
          '/api/auth/login',
          {
            method: 'POST',
            body: JSON.stringify({
              email: email.trim(),
              password,
            }),
          }
        );
        setMemoryAuthToken(res.token);
        await onAuthenticated(res.profile);
      }
    } catch (err) {
      setMemoryAuthToken(null);
      setError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#000000] flex flex-col justify-between p-6">
      <header className="max-w-5xl w-full mx-auto flex items-center justify-between py-2 border-b border-[#4A90E2]">
        <div className="flex items-center gap-3">
          <Clock className="w-6 h-6 text-[#4A90E2]" aria-hidden="true" />
          <span className="text-xl font-bold text-[#000000] tracking-tight">
            {t.appName}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onLanguageChange('bn')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border border-[#4A90E2] transition-colors ${
              language === 'bn'
                ? 'bg-[#4A90E2] text-[#FFFFFF]'
                : 'bg-[#FFFFFF] text-[#000000]'
            }`}
          >
            বাংলা
          </button>
          <button
            type="button"
            onClick={() => onLanguageChange('en')}
            className={`px-3 py-1.5 text-xs font-medium rounded-lg border border-[#4A90E2] transition-colors ${
              language === 'en'
                ? 'bg-[#4A90E2] text-[#FFFFFF]'
                : 'bg-[#FFFFFF] text-[#000000]'
            }`}
          >
            English
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center py-10">
        <div className="w-full max-w-md border border-[#4A90E2] rounded-2xl bg-[#FFFFFF] p-8">
          <div className="flex items-center gap-3 mb-4">
            {isFirstRunClaim ? (
              <ShieldCheck className="w-7 h-7 text-[#4A90E2]" aria-hidden="true" />
            ) : (
              <Lock className="w-7 h-7 text-[#4A90E2]" aria-hidden="true" />
            )}
            <h1 className="text-2xl font-bold text-[#000000] text-balance">
              {isFirstRunClaim ? t.ownerSetupTitle : t.ownerLoginTitle}
            </h1>
          </div>

          <p className="text-sm text-[#000000] leading-relaxed mb-6">
            {isFirstRunClaim ? t.ownerSetupSubtitle : t.ownerLoginSubtitle}
          </p>

          {(error || sessionNotice) && (
            <div
              role="alert"
              className="mb-5 p-3 rounded-xl border-2 border-[#4A90E2] bg-[#FFFFFF] text-sm font-medium text-[#000000]"
            >
              {error || sessionNotice}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {isFirstRunClaim && (
              <div>
                <label
                  htmlFor="auth-fullname"
                  className="block text-sm font-semibold text-[#000000] mb-1.5"
                >
                  {t.fullName}
                </label>
                <input
                  id="auth-fullname"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="block text-sm font-semibold text-[#000000] mb-1.5"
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
                placeholder="owner@example.com"
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-sm font-semibold text-[#000000] mb-1.5"
              >
                {t.password}
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={isFirstRunClaim ? 8 : 1}
                autoComplete={isFirstRunClaim ? 'new-password' : 'current-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-xl border border-[#4A90E2] bg-[#FFFFFF] text-[#000000] text-sm"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-3 px-4 rounded-xl bg-[#4A90E2] text-[#FFFFFF] text-sm font-semibold min-h-[44px] disabled:opacity-60 cursor-pointer"
            >
              {submitting
                ? '...'
                : isFirstRunClaim
                ? t.createOwnerBtn
                : t.loginBtn}
            </button>
          </form>
        </div>
      </main>

      <footer className="max-w-5xl w-full mx-auto text-center text-xs text-[#000000] py-2 border-t border-[#4A90E2]">
        MyTime · Owner-Only Private Workspace · Asia/Dhaka Default
      </footer>
    </div>
  );
};

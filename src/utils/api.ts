import { createClient, type SupabaseClient } from '@supabase/supabase-js';

export type ApiErrorCode =
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'BAD_REQUEST'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ApiErrorCode;
  readonly path: string;
  readonly serverCode?: string;

  constructor(
    message: string,
    status: number,
    code: ApiErrorCode,
    path: string,
    serverCode?: string
  ) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.path = path;
    this.serverCode = serverCode;
  }
}

export interface ApiRequestOptions extends RequestInit {
  /** Skip waiting for initial auth bootstrap (used by startup bootstrap itself). */
  skipAuthWait?: boolean;
  /** Skip automatic 401 refresh + retry and unauthorized callback during initial probe. */
  suppressUnauthorizedCallback?: boolean;
}

type UnauthorizedHandler = (message: string) => void;

let memoryAccessToken: string | null = null;
let supabaseClient: SupabaseClient | null = null;
let unauthorizedHandler: UnauthorizedHandler | null = null;

let authReadyResolved = false;
let authReadyPromise: Promise<void> | null = null;
let resolveAuthReady: (() => void) | null = null;

function readEnvVar(key: string): string {
  const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
  return metaEnv?.[key] || '';
}

function isPublicAuthPath(path: string): boolean {
  return (
    path.startsWith('/api/health') ||
    path.startsWith('/api/auth/status') ||
    path.startsWith('/api/auth/login') ||
    path.startsWith('/api/auth/register') ||
    path.startsWith('/api/auth/claim') ||
    path.startsWith('/api/auth/logout')
  );
}

function classifyHttpError(status: number): ApiErrorCode {
  if (status === 401) return 'AUTH_REQUIRED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status >= 500) return 'SERVER_ERROR';
  return 'BAD_REQUEST';
}

export function resetAuthReady(): void {
  authReadyResolved = false;
  authReadyPromise = new Promise<void>((resolve) => {
    resolveAuthReady = resolve;
  });
}

export function markAuthReady(): void {
  authReadyResolved = true;
  const resolve = resolveAuthReady;
  resolveAuthReady = null;
  authReadyPromise = null;
  resolve?.();
}

export async function waitForAuthReady(): Promise<void> {
  if (authReadyResolved || !authReadyPromise) return;
  await authReadyPromise;
}

export function setUnauthorizedHandler(handler: UnauthorizedHandler | null): void {
  unauthorizedHandler = handler;
}

export function getBrowserSupabaseClient(
  overrideUrl?: string | null,
  overrideAnonKey?: string | null
): SupabaseClient | null {
  const url = overrideUrl || readEnvVar('VITE_SUPABASE_URL');
  const anon = overrideAnonKey || readEnvVar('VITE_SUPABASE_ANON_KEY');
  if (!url || !anon) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(url, anon, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
  }
  return supabaseClient;
}

export async function signInWithGitHub(
  customRedirectUrl?: string
): Promise<{ error?: string }> {
  if (!supabaseClient) {
    return { error: 'Supabase client is not configured.' };
  }
  const redirect =
    customRedirectUrl ||
    (typeof window !== 'undefined' ? `${window.location.origin}` : undefined);
  const { error } = await supabaseClient.auth.signInWithOAuth({
    provider: 'github',
    options: {
      redirectTo: redirect,
    },
  });
  if (error) {
    return { error: error.message };
  }
  return {};
}

export async function sendPasswordResetEmail(
  email: string
): Promise<{ ok: boolean; message: string }> {
  if (supabaseClient) {
    const { error } = await supabaseClient.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: typeof window !== 'undefined' ? `${window.location.origin}` : undefined,
    });
    if (error) throw new Error(error.message);
    return { ok: true, message: 'Password reset link sent to your email.' };
  }
  return { ok: true, message: 'Password reset link simulated in local mode.' };
}

export function setMemoryAuthToken(token: string | null): void {
  memoryAccessToken = token && token.trim() ? token.trim() : null;
}

export function getMemoryAuthToken(): string | null {
  return memoryAccessToken;
}

async function ensureActiveAccessToken(): Promise<string | null> {
  if (memoryAccessToken) return memoryAccessToken;
  if (!supabaseClient) return null;
  try {
    const { data } = await supabaseClient.auth.getSession();
    const token = data.session?.access_token?.trim() || null;
    if (token) {
      memoryAccessToken = token;
    }
    return token;
  } catch {
    return null;
  }
}

async function tryRefreshSupabaseToken(): Promise<string | null> {
  if (!supabaseClient) return null;
  try {
    const { data, error } = await supabaseClient.auth.refreshSession();
    if (error || !data.session?.access_token) {
      return null;
    }
    memoryAccessToken = data.session.access_token;
    return memoryAccessToken;
  } catch {
    return null;
  }
}

async function executeFetchWithHeaders(
  path: string,
  fetchOptions: RequestInit,
  token: string | null
): Promise<Response> {
  const headers = new Headers(fetchOptions.headers || {});
  if (!headers.has('Content-Type') && fetchOptions.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  } else {
    headers.delete('Authorization');
  }

  return fetch(path, {
    ...fetchOptions,
    headers,
  });
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const { skipAuthWait, suppressUnauthorizedCallback, ...fetchOptions } = options;
  const publicPath = isPublicAuthPath(path);

  if (!publicPath && !skipAuthWait) {
    await waitForAuthReady();
  }

  let token = publicPath ? null : await ensureActiveAccessToken();

  let res: Response;
  try {
    res = await executeFetchWithHeaders(path, fetchOptions, token);
  } catch (err) {
    console.error('[MyTime API] Network request failed', {
      path,
      method: fetchOptions.method || 'GET',
      message: err instanceof Error ? err.message : 'Unknown network error',
    });
    throw new ApiError(
      `Network error while reaching ${path}. Check your connection and try again.`,
      0,
      'NETWORK_ERROR',
      path
    );
  }

  // On 401 for protected routes with Supabase session, try refreshing access token once
  if (res.status === 401 && !publicPath && !suppressUnauthorizedCallback && supabaseClient) {
    const refreshed = await tryRefreshSupabaseToken();
    if (refreshed && refreshed !== token) {
      token = refreshed;
      try {
        res = await executeFetchWithHeaders(path, fetchOptions, token);
      } catch (err) {
        console.error('[MyTime API] Network request failed on retry', {
          path,
          method: fetchOptions.method || 'GET',
          message: err instanceof Error ? err.message : 'Unknown network error',
        });
        throw new ApiError(
          `Network error while reaching ${path}. Check your connection and try again.`,
          0,
          'NETWORK_ERROR',
          path
        );
      }
    }
  }

  const text = await res.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      console.error('[MyTime API] Non-JSON server response', {
        path,
        status: res.status,
        contentType: res.headers.get('content-type'),
      });
      const code = classifyHttpError(res.status);
      throw new ApiError(
        res.status === 404
          ? `API endpoint not found (${path}).`
          : `Unexpected server response (${res.status}) from ${path}.`,
        res.status,
        code,
        path
      );
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof json === 'object' && json !== null && 'error' in json
        ? String((json as { error: unknown }).error)
        : `Request to ${path} failed with status ${res.status}`;
    const serverCode =
      typeof json === 'object' &&
      json !== null &&
      'code' in json &&
      typeof (json as { code: unknown }).code === 'string'
        ? (json as { code: string }).code
        : undefined;
    const code = classifyHttpError(res.status);

    console.warn('[MyTime API] Request error', {
      path,
      status: res.status,
      code,
      serverCode,
      error: errMsg,
    });

    if (res.status === 401 && !publicPath) {
      memoryAccessToken = null;
      if (!suppressUnauthorizedCallback) {
        unauthorizedHandler?.(errMsg);
      }
    }

    throw new ApiError(errMsg, res.status, code, path, serverCode);
  }

  return json as T;
}

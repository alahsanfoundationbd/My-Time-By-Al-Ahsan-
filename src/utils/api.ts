import { createClient, type SupabaseClient } from '@supabase/supabase-js';

let memoryAccessToken: string | null = null;
let supabaseClient: SupabaseClient | null = null;

export function getBrowserSupabaseClient(
  overrideUrl?: string | null,
  overrideAnonKey?: string | null
): SupabaseClient | null {
  const url = overrideUrl || import.meta.env.VITE_SUPABASE_URL || '';
  const anon = overrideAnonKey || import.meta.env.VITE_SUPABASE_ANON_KEY || '';
  if (!url || !anon) return null;
  if (!supabaseClient) {
    supabaseClient = createClient(url, anon);
  }
  return supabaseClient;
}

export function setMemoryAuthToken(token: string | null): void {
  memoryAccessToken = token;
}

export function getMemoryAuthToken(): string | null {
  return memoryAccessToken;
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryAccessToken) {
    headers.set('Authorization', `Bearer ${memoryAccessToken}`);
  }

  const res = await fetch(path, {
    ...options,
    headers,
  });

  const text = await res.text();
  let json: unknown = {};
  if (text) {
    try {
      json = JSON.parse(text);
    } catch {
      throw new Error(`Unexpected server response (${res.status}).`);
    }
  }

  if (!res.ok) {
    const errMsg =
      typeof json === 'object' && json !== null && 'error' in json
        ? String((json as { error: unknown }).error)
        : `Request failed with status ${res.status}`;
    throw new Error(errMsg);
  }

  return json as T;
}

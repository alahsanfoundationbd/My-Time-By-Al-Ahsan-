import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ApiError,
  apiRequest,
  getMemoryAuthToken,
  markAuthReady,
  resetAuthReady,
  setMemoryAuthToken,
  setUnauthorizedHandler,
} from './api';

test('apiRequest awaits auth initialization gate for protected routes while allowing /api/auth/status immediately', async () => {
  const originalFetch = globalThis.fetch;
  const order: string[] = [];

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const authHeader = new Headers(init?.headers).get('Authorization');
    order.push(`${url}:${authHeader || 'none'}`);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    setMemoryAuthToken(null);
    setUnauthorizedHandler(null);
    resetAuthReady();

    const protectedCall = apiRequest<{ ok: boolean }>('/api/dashboard');
    await apiRequest<{ ok: boolean }>('/api/auth/status', { skipAuthWait: true });
    order.push('auth-bootstrap-finished');
    setMemoryAuthToken('bootstrapped-token');
    markAuthReady();

    const dash = await protectedCall;
    assert.equal(dash.ok, true);
    assert.deepEqual(order, [
      '/api/auth/status:none',
      'auth-bootstrap-finished',
      '/api/dashboard:Bearer bootstrapped-token',
    ]);
  } finally {
    setMemoryAuthToken(null);
    markAuthReady();
    globalThis.fetch = originalFetch;
  }
});

test('apiRequest classifies 401 and invokes unauthorized handler without triggering on 404', async () => {
  const originalFetch = globalThis.fetch;
  let unauthorizedMsg: string | null = null;

  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url === '/api/dashboard') {
      return new Response(JSON.stringify({ error: 'Invalid or expired session.' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ error: 'API route not found.' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    markAuthReady();
    setMemoryAuthToken('expired-token');
    setUnauthorizedHandler((msg) => {
      unauthorizedMsg = msg;
    });

    await assert.rejects(
      () => apiRequest('/api/dashboard'),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 401 &&
        err.code === 'AUTH_REQUIRED' &&
        err.message === 'Invalid or expired session.'
    );
    assert.equal(unauthorizedMsg, 'Invalid or expired session.');
    assert.equal(getMemoryAuthToken(), null);

    unauthorizedMsg = null;
    await assert.rejects(
      () => apiRequest('/api/unknown-endpoint'),
      (err: unknown) =>
        err instanceof ApiError && err.status === 404 && err.code === 'NOT_FOUND'
    );
    assert.equal(unauthorizedMsg, null);
  } finally {
    setMemoryAuthToken(null);
    setUnauthorizedHandler(null);
    globalThis.fetch = originalFetch;
  }
});

test('apiRequest preserves serverCode for SUPABASE_SCHEMA_MISSING (503)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(
      JSON.stringify({
        error:
          'Supabase tables are not initialized yet. Run supabase/migrations/001_initial_schema.sql in your Supabase SQL Editor.',
        code: 'SUPABASE_SCHEMA_MISSING',
      }),
      {
        status: 503,
        headers: { 'Content-Type': 'application/json' },
      }
    )) as typeof fetch;

  try {
    markAuthReady();
    await assert.rejects(
      () => apiRequest('/api/dashboard'),
      (err: unknown) =>
        err instanceof ApiError &&
        err.status === 503 &&
        err.code === 'SERVER_ERROR' &&
        err.serverCode === 'SUPABASE_SCHEMA_MISSING'
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('apiRequest allows /api/auth/register immediately without authorization barrier', async () => {
  const originalFetch = globalThis.fetch;
  let requestedPath = '';
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    requestedPath = String(input);
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    resetAuthReady();
    const res = await apiRequest<{ ok: boolean }>('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        email: 'test@example.com',
        password: 'password123',
        full_name: 'Test',
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(requestedPath, '/api/auth/register');
  } finally {
    markAuthReady();
    globalThis.fetch = originalFetch;
  }
});

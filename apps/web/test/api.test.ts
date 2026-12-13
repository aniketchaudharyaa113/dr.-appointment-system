import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  fetchApi,
  getCurrentUser,
  markAllNotificationsRead,
  markNotificationRead,
  refreshAccessToken,
  setCurrentUser,
} from '../src/lib/api.ts';

describe('Web fetchApi & Single-flight token refresh', () => {
  it('should handle 204 No Content without throwing JSON parse error', async () => {
    const originalFetch = global.fetch;
    try {
      global.fetch = (async () => {
        return new Response(null, { status: 204, statusText: 'No Content' });
      }) as any;

      const result = await fetchApi('/test/no-content');
      assert.strictEqual(result, undefined);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should deduplicate concurrent 401 refresh calls to a single refresh request', async () => {
    const originalFetch = global.fetch;
    let refreshCallCount = 0;
    let apiCallCount = 0;

    try {
      global.fetch = (async (url: string) => {
        if (url.includes('/auth/refresh')) {
          refreshCallCount++;
          // Simulate network latency
          await new Promise((r) => setTimeout(r, 50));
          return new Response(JSON.stringify({ accessToken: 'new-valid-token' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        apiCallCount++;
        if (apiCallCount <= 3) {
          // Initial concurrent calls fail with 401
          return new Response(JSON.stringify({ message: 'Unauthorized' }), {
            status: 401,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        // Retry succeeds
        return new Response(JSON.stringify({ success: true, count: apiCallCount }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as any;

      // Launch 3 concurrent requests that encounter 401
      const [r1, r2, r3] = await Promise.all([
        fetchApi<{ success: boolean }>('/test/resource1'),
        fetchApi<{ success: boolean }>('/test/resource2'),
        fetchApi<{ success: boolean }>('/test/resource3'),
      ]);

      assert.strictEqual(refreshCallCount, 1, 'Only one refresh call should be made');
      assert.strictEqual(r1.success, true);
      assert.strictEqual(r2.success, true);
      assert.strictEqual(r3.success, true);
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('should surface Zod validation field details instead of generic Validation failed', async () => {
    const originalFetch = global.fetch;
    try {
      global.fetch = (async () => {
        return new Response(
          JSON.stringify({
            statusCode: 400,
            message: 'Validation failed',
            error: 'Bad Request',
            details: {
              password: ['Password must contain at least one number'],
            },
          }),
          {
            status: 400,
            headers: { 'Content-Type': 'application/json' },
          },
        );
      }) as any;

      await assert.rejects(
        () => fetchApi('/auth/register', { method: 'POST', body: '{}' }),
        (err: Error) => {
          assert.strictEqual(err.message, 'Password must contain at least one number');
          return true;
        },
      );
    } finally {
      global.fetch = originalFetch;
    }
  });

  it('B25: refreshAccessToken preserves current session on transient network/503 error and clears on 401', async () => {
    const originalFetch = global.fetch;
    try {
      setCurrentUser({
        id: 'u1',
        name: 'Patient One',
        email: 'p1@medibook.test',
        role: 'PATIENT',
        token: 'old-token',
      });

      // Transient network error should NOT clear currentUser
      global.fetch = (async () => {
        throw new TypeError('Failed to fetch');
      }) as any;
      const netRes = await refreshAccessToken();
      assert.strictEqual(netRes, null);
      assert.strictEqual(getCurrentUser()?.id, 'u1');

      // Transient 503 should NOT clear currentUser
      global.fetch = (async () =>
        new Response(null, { status: 503, statusText: 'Service Unavailable' })) as any;
      const err503 = await refreshAccessToken();
      assert.strictEqual(err503, null);
      assert.strictEqual(getCurrentUser()?.id, 'u1');

      // Explicit 401 Unauthorized MUST clear currentUser
      global.fetch = (async () =>
        new Response(null, { status: 401, statusText: 'Unauthorized' })) as any;
      const err401 = await refreshAccessToken();
      assert.strictEqual(err401, null);
      assert.strictEqual(getCurrentUser(), null);
    } finally {
      global.fetch = originalFetch;
      setCurrentUser(null);
    }
  });

  it('P1-3: marks notifications and mark-all read using POST instead of PATCH', async () => {
    const originalFetch = global.fetch;
    const calls: Array<{ url: string; method?: string }> = [];
    try {
      setCurrentUser({
        id: 'u1',
        name: 'Patient One',
        email: 'p1@medibook.test',
        role: 'PATIENT',
        token: 'tok-123',
      });
      global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        calls.push({ url: String(input), method: init?.method });
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as any;

      await markNotificationRead('notif-42');
      await markAllNotificationsRead();

      assert.strictEqual(calls.length, 2);
      assert.strictEqual(calls[0].method, 'POST');
      assert.ok(calls[0].url.endsWith('/notifications/notif-42/read'));
      assert.strictEqual(calls[1].method, 'POST');
      assert.ok(calls[1].url.endsWith('/notifications/read-all'));
    } finally {
      global.fetch = originalFetch;
      setCurrentUser(null);
    }
  });
});

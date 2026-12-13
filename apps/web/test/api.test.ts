import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  fetchApi,
  getCurrentUser,
  markAllNotificationsRead,
  markNotificationRead,
  refreshAccessToken,
  setCurrentUser,
  uploadAndVerifyConsultationAttachment,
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

  it('P1-8: verifies uploaded attachment before returning fileKey and rejects when verify fails', async () => {
    const originalFetch = global.fetch;
    const steps: string[] = [];
    try {
      setCurrentUser({
        id: 'u1',
        name: 'Patient One',
        email: 'p1@medibook.test',
        role: 'PATIENT',
        token: 'tok-123',
      });
      global.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        steps.push(`${init?.method || 'GET'} ${url}`);
        if (url.endsWith('/attachments/upload-url')) {
          return new Response(
            JSON.stringify({ uploadUrl: 'http://minio.local/presigned-put', fileKey: 'appointments/a1/doc.pdf' }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'http://minio.local/presigned-put') {
          return new Response(null, { status: 200 });
        }
        if (url.endsWith('/attachments/verify')) {
          return new Response(JSON.stringify({ isVerified: true }), {
            status: 201,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(null, { status: 404 });
      }) as any;

      const verified = await uploadAndVerifyConsultationAttachment('a1', {
        name: 'lab.pdf',
        type: 'application/pdf',
        size: 128,
      });
      assert.strictEqual(verified.fileKey, 'appointments/a1/doc.pdf');
      assert.strictEqual(steps.length, 3);
      assert.ok(steps[0].includes('/attachments/upload-url'));
      assert.strictEqual(steps[1], 'PUT http://minio.local/presigned-put');
      assert.ok(steps[2].includes('/attachments/verify'));

      // When verify returns 400, helper throws BEFORE any chat message can be emitted
      global.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/attachments/upload-url')) {
          return new Response(
            JSON.stringify({ uploadUrl: 'http://minio.local/put2', fileKey: 'k2' }),
            { status: 201, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'http://minio.local/put2') return new Response(null, { status: 200 });
        return new Response(JSON.stringify({ message: 'Invalid magic bytes' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as any;

      await assert.rejects(
        () =>
          uploadAndVerifyConsultationAttachment('a1', {
            name: 'bad.pdf',
            type: 'application/pdf',
            size: 64,
          }),
        /Invalid magic bytes/,
      );
    } finally {
      global.fetch = originalFetch;
      setCurrentUser(null);
    }
  });

  it('P1-9: fetchApi keeps session and throws retryable error on refresh network failure instead of redirecting', async () => {
    const originalFetch = global.fetch;
    const originalWindow = (globalThis as any).window;
    const mockLocation = { pathname: '/appointments', search: '', href: '' };
    (globalThis as any).window = {
      location: mockLocation,
      dispatchEvent: () => true,
    };

    try {
      setCurrentUser({
        id: 'u-p19',
        name: 'Patient P19',
        email: 'p19@medibook.test',
        role: 'PATIENT',
        token: 'expired-access-tok',
      });

      global.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/auth/refresh')) {
          throw new TypeError('Network unreachable');
        }
        return new Response(null, { status: 401 });
      }) as any;

      await assert.rejects(
        () => fetchApi('/appointments'),
        /Temporary network error while refreshing session/,
      );
      assert.strictEqual(mockLocation.href, '', 'Must NOT redirect to /auth/login on transient network blip');
      assert.strictEqual(getCurrentUser()?.id, 'u-p19', 'Must preserve user session on transient network blip');

      // Contrast: 401 from /auth/refresh DOES clear session and trigger login redirect
      global.fetch = (async () => new Response(null, { status: 401 })) as any;
      await assert.rejects(() => fetchApi('/appointments'));
      assert.strictEqual(getCurrentUser(), null);
      assert.strictEqual(mockLocation.href, '/auth/login?redirect=%2Fappointments');
    } finally {
      global.fetch = originalFetch;
      if (originalWindow === undefined) {
        delete (globalThis as any).window;
      } else {
        (globalThis as any).window = originalWindow;
      }
      setCurrentUser(null);
    }
  });
});

export const API_URL = process.env.NEXT_PUBLIC_API_URL || '/api';

export interface UserSession {
  id: string;
  name: string;
  email: string;
  role: 'PATIENT' | 'DOCTOR' | 'ADMIN' | 'DRIVER';
  token?: string;
}

let inMemoryAccessToken: string | null = null;
let inMemoryCurrentUser: UserSession | null = null;

export function getAuthToken(): string | null {
  return inMemoryAccessToken;
}

export function setAuthToken(token: string | null) {
  inMemoryAccessToken = token;
}

export function getCurrentUser(): UserSession | null {
  return inMemoryCurrentUser;
}

export function setCurrentUser(user: UserSession | null) {
  inMemoryCurrentUser = user;
  if (user?.token) {
    inMemoryAccessToken = user.token;
  } else if (!user) {
    inMemoryAccessToken = null;
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('medibook-auth-change'));
  }
}

export type RefreshResult = {
  token: string | null;
  outcome: 'ok' | 'unauthenticated' | 'transient_error';
};

let inFlightRefresh: Promise<RefreshResult> | null = null;

export async function refreshAccessTokenDetailed(): Promise<RefreshResult> {
  if (inFlightRefresh) {
    return inFlightRefresh;
  }

  inFlightRefresh = (async (): Promise<RefreshResult> => {
    try {
      const refreshRes = await fetch(`${API_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });

      if (!refreshRes.ok) {
        if (refreshRes.status === 401 || refreshRes.status === 403) {
          setAuthToken(null);
          setCurrentUser(null);
          return { token: null, outcome: 'unauthenticated' };
        }
        return { token: null, outcome: 'transient_error' };
      }

      const refreshed = await refreshRes.json();
      const newToken = refreshed?.accessToken || null;
      if (newToken) {
        setAuthToken(newToken);
        const cur = getCurrentUser();
        if (cur) {
          setCurrentUser({ ...cur, token: newToken });
        }
        return { token: newToken, outcome: 'ok' };
      }

      setAuthToken(null);
      setCurrentUser(null);
      return { token: null, outcome: 'unauthenticated' };
    } catch {
      // Preserve in-memory session state on transient network errors so offline blips don't force logout
      return { token: null, outcome: 'transient_error' };
    } finally {
      inFlightRefresh = null;
    }
  })();

  return inFlightRefresh;
}

export async function refreshAccessToken(): Promise<string | null> {
  const { token } = await refreshAccessTokenDetailed();
  return token;
}

function formatApiErrorDetails(details: unknown): string | null {
  if (!details || typeof details !== 'object') return null;

  const entries = Object.entries(details as Record<string, unknown>);
  const messages: string[] = [];

  for (const [field, value] of entries) {
    if (!Array.isArray(value)) continue;
    for (const item of value) {
      if (typeof item !== 'string' || !item.trim()) continue;
      const trimmed = item.trim();
      const includesField = trimmed.toLowerCase().includes(field.toLowerCase());
      messages.push(includesField ? trimmed : `${field}: ${trimmed}`);
    }
  }

  return messages.length > 0 ? messages.join(' • ') : null;
}

export async function fetchApi<T = any>(
  endpoint: string,
  options: RequestInit = {},
): Promise<T> {
  const token = getAuthToken();
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const normalized = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
  let res = await fetch(`${API_URL}${normalized}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  if (
    res.status === 401 &&
    !normalized.startsWith('/auth/login') &&
    !normalized.startsWith('/auth/register') &&
    !normalized.startsWith('/auth/refresh')
  ) {
    // Single-flight refresh queue
    const { token: refreshedToken, outcome } = await refreshAccessTokenDetailed();
    if (refreshedToken) {
      headers.set('Authorization', `Bearer ${refreshedToken}`);
      const retryRes = await fetch(`${API_URL}${normalized}`, {
        ...options,
        credentials: 'include',
        headers,
      });
      if (retryRes.status === 204) {
        return undefined as T;
      }
      if (retryRes.ok) {
        const text = await retryRes.text();
        return text ? (JSON.parse(text) as T) : (undefined as T);
      }
      res = retryRes;
    } else if (outcome === 'unauthenticated') {
      if (
        typeof window !== 'undefined' &&
        !window.location.pathname.startsWith('/auth/login') &&
        !window.location.pathname.startsWith('/login')
      ) {
        const currentPath = window.location.pathname + window.location.search;
        window.location.href = `/auth/login?redirect=${encodeURIComponent(currentPath)}`;
      }
    } else {
      throw new Error('Temporary network error while refreshing session. Please retry.');
    }
  }

  if (res.status === 204) {
    return undefined as T;
  }

  if (!res.ok) {
    let errorMsg = `Request failed (${res.status})`;
    try {
      const errorJson = await res.json();
      const detailMsg = formatApiErrorDetails(errorJson?.details);
      errorMsg = detailMsg || errorJson?.message || errorJson?.error || errorMsg;
    } catch {
      // ignore non-json
    }
    throw new Error(errorMsg);
  }

  const text = await res.text();
  return text ? (JSON.parse(text) as T) : (undefined as T);
}

export const fetchWithAuth = fetchApi;

export function markNotificationRead(id: string) {
  return fetchApi(`/notifications/${encodeURIComponent(id)}/read`, { method: 'POST' });
}

export function markAllNotificationsRead() {
  return fetchApi('/notifications/read-all', { method: 'POST' });
}

export async function uploadAndVerifyConsultationAttachment(
  appointmentId: string,
  file: { name: string; type: string; size: number } | File,
): Promise<{ fileKey: string }> {
  const mimeType = file.type || 'application/pdf';
  const { uploadUrl, fileKey } = await fetchApi<{
    uploadUrl: string;
    fileKey: string;
  }>(`/consultations/${encodeURIComponent(appointmentId)}/attachments/upload-url`, {
    method: 'POST',
    body: JSON.stringify({
      fileName: file.name,
      mimeType,
      sizeBytes: file.size,
    }),
  });

  const putRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': mimeType },
    body: file as BodyInit,
  });
  if (!putRes.ok) {
    throw new Error(`Upload to object storage failed (${putRes.status})`);
  }

  await fetchApi(`/consultations/${encodeURIComponent(appointmentId)}/attachments/verify`, {
    method: 'POST',
    body: JSON.stringify({ fileKey }),
  });

  return { fileKey };
}

export function getIstDateOffset(offsetDays = 0): string {
  const target = new Date(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(target);
}

export function formatIstDateTime(iso: string): string {
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(dt);
}

export function formatIstTime(iso: string): string {
  const dt = new Date(iso);
  if (isNaN(dt.getTime())) return iso;
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
  }).format(dt);
}

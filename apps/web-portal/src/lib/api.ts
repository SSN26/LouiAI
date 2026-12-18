export const API_BASE_URL =
  process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export function getApiBaseUrl(): string {
  if (typeof window !== 'undefined') {
    const override = window.localStorage.getItem('louiai_api_url');
    if (override) return override.replace(/\/$/, '');
  }
  return API_BASE_URL.replace(/\/$/, '');
}

export interface AuthSession {
  accessToken: string;
  refreshToken?: string;
  user: {
    id: string;
    email: string;
    fullName: string;
    tenantId: string | null;
    tenantSlug: string | null;
    isPlatformAdmin: boolean;
    roles: string[];
    permissions: string[];
  };
}

export function getSavedSession(): AuthSession | null {
  if (typeof window === 'undefined') return null;
  const raw = window.localStorage.getItem('louiai_session');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AuthSession;
  } catch {
    return null;
  }
}

export function saveSession(session: AuthSession | null) {
  if (typeof window === 'undefined') return;
  if (!session) {
    window.localStorage.removeItem('louiai_session');
  } else {
    window.localStorage.setItem('louiai_session', JSON.stringify(session));
  }
}

export async function apiFetch<T = unknown>(
  path: string,
  options: RequestInit & { token?: string; apiKey?: string; tenantId?: string } = {},
): Promise<T> {
  const session = getSavedSession();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> | undefined),
  };

  const token = options.token || session?.accessToken;
  if (options.apiKey) {
    headers['X-API-Key'] = options.apiKey;
  } else if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  if (options.tenantId) {
    headers['X-Tenant-Id'] = options.tenantId;
  }

  const res = await fetch(`${getApiBaseUrl()}${path}`, {
    ...options,
    headers,
    cache: 'no-store',
  });

  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    throw new Error(data?.message || `API ${res.status}: ${text}`);
  }
  return data as T;
}

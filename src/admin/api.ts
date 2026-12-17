export class ApiError extends Error {
  status: number;
  data: Record<string, unknown>;
  constructor(message: string, status: number, data: Record<string, unknown> = {}) {
    super(message);
    this.status = status;
    this.data = data;
  }
}

export async function apiFetch<T = unknown>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('X-Requested-With', 'XMLHttpRequest');

  const res = await fetch(url, {
    ...options,
    headers,
    credentials: 'include',
  });

  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { error: text || `HTTP ${res.status}` };
  }

  if (!res.ok) {
    const isAuthChallengeEndpoint =
      url.startsWith('/api/admin/auth/request-otp') ||
      url.startsWith('/api/admin/auth/verify-otp') ||
      url.startsWith('/api/admin/auth/mfa/') ||
      url.startsWith('/api/admin/auth/logout') ||
      url === '/api/admin/auth/me';
    if (res.status === 401 && url.startsWith('/api/admin/') && !isAuthChallengeEndpoint && typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('admin-session-expired', {
          detail: String(json.error || 'Administrator session expired due to inactivity.'),
        })
      );
    }
    throw new ApiError(String(json.error || `Request failed (${res.status})`), res.status, json);
  }
  return json as T;
}

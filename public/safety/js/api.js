// Thin wrapper around fetch for the Safety API. Everything lives under /api/m/safety/ (the Hub's
// module address rule); the Hub's sign-in cookie is sent automatically because it is the same site.
export const API_BASE = '/api/m/safety/api';
export const EXPORT_BASE = '/api/m/safety/export';

export class ApiError extends Error {
  constructor(status, message, offline = false) {
    super(message);
    this.status = status;
    this.offline = offline;
  }
}

export async function api(path, { method = 'GET', body, form } = {}) {
  let res;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: form || (body !== undefined ? JSON.stringify(body) : undefined),
    });
  } catch {
    throw new ApiError(0, 'No connection. Check your signal and try again.', true);
  }
  if (res.status === 401) window.dispatchEvent(new CustomEvent('auth-required'));
  const type = res.headers.get('content-type') || '';
  const data = type.includes('json') ? await res.json().catch(() => ({})) : null;
  if (!res.ok) throw new ApiError(res.status, data?.error || `Request failed (${res.status})`);
  return data;
}

export const qs = (obj) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(obj || {})) if (v !== undefined && v !== null && v !== '') p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : '';
};

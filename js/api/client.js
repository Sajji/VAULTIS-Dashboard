/**
 * VAULTIS — API client core.
 * - Resolves baseURL dynamically from the browser address bar (never hardcoded).
 * - Relies on the existing Collibra browser session (no credentials stored).
 * - Acquires a CSRF token from /rest/2.0/auth/sessions/current?include=csrfToken
 *   and attaches it as X-CSRF-TOKEN on every non-GET request.
 * - On 401/403 the token is refreshed once and the request retried once.
 */

export const baseURL = window.location.origin;

let csrfToken = null;
let sessionInfo = null;

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

/** Fetch (or refresh) the CSRF token from the current Collibra session. */
export async function refreshCsrfToken() {
  const res = await fetch(
    `${baseURL}/rest/2.0/auth/sessions/current?include=csrfToken`,
    { credentials: 'same-origin', headers: { Accept: 'application/json' } }
  );
  if (!res.ok) {
    throw new ApiError(
      'Not authenticated. Open this dashboard from your Collibra environment while logged in.',
      res.status
    );
  }
  sessionInfo = await res.json();
  csrfToken = sessionInfo.csrfToken || null;
  return csrfToken;
}

/** Current session details (user, csrfToken). Cached after first call. */
export async function getSession() {
  if (!sessionInfo) await refreshCsrfToken();
  return sessionInfo;
}

/**
 * Core fetch wrapper. `path` is relative to the Collibra base URL,
 * e.g. '/rest/2.0/statuses'. Returns parsed JSON ({} for empty bodies).
 */
export async function apiFetch(path, { method = 'GET', body, signal, headers = {} } = {}) {
  const doFetch = async () => {
    const h = { Accept: 'application/json', ...headers };
    if (body !== undefined) h['Content-Type'] = 'application/json';
    if (method !== 'GET') {
      if (!csrfToken) await refreshCsrfToken();
      h['X-CSRF-TOKEN'] = csrfToken;
    }
    return fetch(`${baseURL}${path}`, {
      method,
      credentials: 'same-origin',
      headers: h,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  };

  let res = await doFetch();
  if (res.status === 401 || res.status === 403) {
    // Session/token may have rotated — refresh once and retry once.
    try { await refreshCsrfToken(); } catch (e) { throw e; }
    res = await doFetch();
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new ApiError(`${method} ${path} → HTTP ${res.status}`, res.status, text);
  }
  const text = await res.text();
  return text ? JSON.parse(text) : {};
}

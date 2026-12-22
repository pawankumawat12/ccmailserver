const API_BASE = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000';

let accessTokenMemory = '';
let refreshInFlight = null;

export function getAccessToken() {
  return accessTokenMemory;
}

export function setAccessToken(token) {
  accessTokenMemory = token || '';
}

export async function refreshSession() {
  if (refreshInFlight) return refreshInFlight;

  refreshInFlight = (async () => {
    try {
      const res = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
      });
      if (!res.ok) {
        setAccessToken('');
        return { token: '', user: null };
      }
      const data = await res.json().catch(() => ({}));
      const nextToken = data.accessToken || data.token || '';
      setAccessToken(nextToken);
      return { token: nextToken, user: data.user || null };
    } catch {
      setAccessToken('');
      return { token: '', user: null };
    } finally {
      refreshInFlight = null;
    }
  })();

  return refreshInFlight;
}

export async function refreshAccessToken() {
  const session = await refreshSession();
  return session.token;
}

const NO_RETRY_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/change-password',
]);

async function apiRequest(path, options = {}, allowRetry = true) {
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  if (accessTokenMemory) {
    headers.Authorization = `Bearer ${accessTokenMemory}`;
  }

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: 'include',
    headers,
  });

  const basePath = path.split('?')[0];
  if (res.status === 401 && allowRetry && !NO_RETRY_PATHS.has(basePath)) {
    const renewed = await refreshAccessToken();
    if (renewed) {
      return apiRequest(path, options, false);
    }
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (
      res.status === 403 &&
      data?.code === 'PASSWORD_CHANGE_REQUIRED' &&
      typeof window !== 'undefined' &&
      window.location.pathname !== '/login'
    ) {
      window.location.replace('/login');
    }
    const err = new Error(data.message || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const authApi = {
  login: (payload) =>
    apiRequest('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }, false),
  refresh: refreshAccessToken,
  logout: () => apiRequest('/api/auth/logout', { method: 'POST' }, false),
  me: () => apiRequest('/api/auth/me'),
  updateTheme: (theme) =>
    apiRequest('/api/auth/theme', { method: 'PATCH', body: JSON.stringify({ theme }) }),
  changePassword: async (payload) => {
    const data = await apiRequest('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    if (data?.accessToken || data?.token) {
      setAccessToken(data.accessToken || data.token);
    }
    return data;
  },
};

export const appPasswordsApi = {
  list: () => apiRequest('/api/auth/app-passwords'),
  create: (label) =>
    apiRequest('/api/auth/app-passwords', {
      method: 'POST',
      body: JSON.stringify({ label }),
    }),
  revoke: (id) => apiRequest(`/api/auth/app-passwords/${id}`, { method: 'DELETE' }),
};

export const adminsApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') qs.set(key, String(val));
    });
    const query = qs.toString();
    return apiRequest(query ? `/api/auth/admins?${query}` : '/api/auth/admins');
  },
  create: (payload) =>
    apiRequest('/api/auth/admins', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id, payload) =>
    apiRequest(`/api/auth/admins/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  remove: (id) => apiRequest(`/api/auth/admins/${id}`, { method: 'DELETE' }),
};

export const hrmsApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') qs.set(key, String(val));
    });
    const query = qs.toString();
    return apiRequest(query ? `/api/auth/hrms?${query}` : '/api/auth/hrms');
  },
  create: (payload) =>
    apiRequest('/api/auth/hrms', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id, payload) =>
    apiRequest(`/api/auth/hrms/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  remove: (id) => apiRequest(`/api/auth/hrms/${id}`, { method: 'DELETE' }),
};

export const domainsApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') qs.set(key, String(val));
    });
    const query = qs.toString();
    return apiRequest(query ? `/api/domains?${query}` : '/api/domains');
  },
  create: (payload) => apiRequest('/api/domains', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id, payload) =>
    apiRequest(`/api/domains/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  rotateDkim: (id) => apiRequest(`/api/domains/${id}/rotate-dkim`, { method: 'POST' }),
  verifyDns: (id) => apiRequest(`/api/domains/${id}/verify-dns`),
  remove: (id) => apiRequest(`/api/domains/${id}`, { method: 'DELETE' }),
  removeMany: (ids) =>
    apiRequest('/api/domains/bulk-delete', { method: 'POST', body: JSON.stringify({ ids }) }),
  createMailbox: (payload) =>
    apiRequest('/api/domains/mailboxes', { method: 'POST', body: JSON.stringify(payload) }),
  updateMailbox: (mailboxId, payload) =>
    apiRequest(`/api/domains/mailboxes/${mailboxId}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  resetMailboxPassword: (mailboxId, password) =>
    apiRequest(`/api/domains/mailboxes/${mailboxId}/password`, {
      method: 'PATCH',
      body: JSON.stringify({ password }),
    }),
  removeMailbox: (mailboxId) =>
    apiRequest(`/api/domains/mailboxes/${mailboxId}`, { method: 'DELETE' }),
};

export const mailApi = {
  list: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([key, val]) => {
      if (val !== undefined && val !== null && val !== '') qs.set(key, String(val));
    });
    return apiRequest(`/api/mail?${qs.toString()}`);
  },
  get: (id) => apiRequest(`/api/mail/${id}`),
  saveDraft: (payload) =>
    apiRequest('/api/mail/drafts', { method: 'POST', body: JSON.stringify(payload) }),
  send: (payload) => apiRequest('/api/mail/send', { method: 'POST', body: JSON.stringify(payload) }),
  suggestRecipients: (q = '', options = {}) =>
    apiRequest(`/api/mail/recipients/suggest?q=${encodeURIComponent(q)}`, options),
  checkRecipient: (email) =>
    apiRequest(`/api/mail/recipients/check?email=${encodeURIComponent(email)}`),
  update: (id, payload) =>
    apiRequest(`/api/mail/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  remove: (id) => apiRequest(`/api/mail/${id}`, { method: 'DELETE' }),
};

export async function downloadAttachmentFile(emailId, attachmentId, filename) {
  let token = getAccessToken();
  let res = await fetch(`${API_BASE}/api/mail/${emailId}/attachments/${attachmentId}`, {
    credentials: 'include',
    headers: { Authorization: `Bearer ${token}` },
  });

  if (res.status === 401) {
    token = await refreshAccessToken();
    if (token) {
      res = await fetch(`${API_BASE}/api/mail/${emailId}/attachments/${attachmentId}`, {
        credentials: 'include',
        headers: { Authorization: `Bearer ${token}` },
      });
    }
  }

  if (!res.ok) throw new Error('Failed to download attachment');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'attachment';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export async function fetchAttachmentDataUrl(emailId, attachmentId) {
  let token = getAccessToken();
  let res = await fetch(
    `${API_BASE}/api/mail/${emailId}/attachments/${attachmentId}?inline=1`,
    {
      credentials: 'include',
      headers: { Authorization: `Bearer ${token}` },
    }
  );

  if (res.status === 401) {
    token = await refreshAccessToken();
    if (token) {
      res = await fetch(
        `${API_BASE}/api/mail/${emailId}/attachments/${attachmentId}?inline=1`,
        {
          credentials: 'include',
          headers: { Authorization: `Bearer ${token}` },
        }
      );
    }
  }

  if (!res.ok) return '';
  const blob = await res.blob();
  if (!blob.type.startsWith('image/')) return '';

  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => resolve('');
    reader.readAsDataURL(blob);
  });
}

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
        return { token: '', user: null, status: res.status };
      }
      const data = await res.json().catch(() => ({}));
      const nextToken = data.accessToken || data.token || '';
      setAccessToken(nextToken);
      return { token: nextToken, user: data.user || null, status: res.status };
    } catch {
      setAccessToken('');
      return { token: '', user: null, networkError: true };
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
  '/api/auth/forgot-password',
  '/api/auth/reset-password',
  '/api/auth/reset-password/verify',
]);

function extractErrorMessage(res, rawText = '', parsedData = {}) {
  const jsonMsg =
    parsedData?.message ||
    parsedData?.error ||
    parsedData?.detail ||
    '';
  if (typeof jsonMsg === 'string' && jsonMsg.trim()) {
    return jsonMsg.trim();
  }

  const text = String(rawText || '').trim();
  if (text) {
    // Handle HTML error pages (e.g. Nginx 413 Request Entity Too Large / 502 Bad Gateway)
    const isHtml = /<(?:!doctype|html|head|body|title|h1)\b/i.test(text);
    if (isHtml) {
      const h1Match = text.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i);
      const titleMatch = text.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const extracted = (h1Match?.[1] || titleMatch?.[1] || '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (extracted) {
        if (res.status === 413) {
          return `${extracted} — server/Nginx upload limit exceeded (max 10 MB/file, 20 MB total).`;
        }
        return extracted.slice(0, 220);
      }
    } else {
      return text.replace(/\s+/g, ' ').slice(0, 220);
    }
  }

  const statusHints = {
    400: 'Bad Request — invalid input or request payload.',
    401: 'Unauthorized — please sign in again.',
    403: 'Forbidden — you do not have permission for this action.',
    404: 'Not Found — requested resource does not exist.',
    413: 'Payload Too Large — file exceeds the allowed upload limit (max 10 MB/file, 20 MB total).',
    429: 'Too Many Requests — please wait a moment and try again.',
    500: 'Internal Server Error — check backend logs for details.',
    502: 'Bad Gateway — backend mail server is unreachable or restarting.',
    503: 'Service Unavailable — server is temporarily overloaded or down.',
    504: 'Gateway Time-out — server took too long to respond.',
  };
  if (statusHints[res.status]) return statusHints[res.status];

  return res.statusText ? `${res.status} ${res.statusText}` : `HTTP Error ${res.status}`;
}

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

  const rawText = await res.text().catch(() => '');
  let data = {};
  if (rawText) {
    try {
      data = JSON.parse(rawText);
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    if (
      res.status === 403 &&
      data?.code === 'PASSWORD_CHANGE_REQUIRED' &&
      typeof window !== 'undefined' &&
      window.location.pathname !== '/login'
    ) {
      window.location.replace('/login');
    }
    const err = new Error(extractErrorMessage(res, rawText, data));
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
  updateRecoveryEmail: (recoveryEmail) =>
    apiRequest('/api/auth/recovery-email', {
      method: 'PATCH',
      body: JSON.stringify({ recoveryEmail }),
    }),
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
  forgotPassword: (email) =>
    apiRequest('/api/auth/forgot-password', { method: 'POST', body: JSON.stringify({ email }) }, false),
  verifyResetToken: (token) =>
    apiRequest(`/api/auth/reset-password/verify?token=${encodeURIComponent(token || '')}`, {}, false),
  resetPassword: (payload) =>
    apiRequest('/api/auth/reset-password', { method: 'POST', body: JSON.stringify(payload) }, false),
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
  getStorage: () => apiRequest('/api/mail/storage'),
  getStorageSettings: () => apiRequest('/api/mail/storage/settings'),
  updateStorageSettings: (payload) =>
    apiRequest('/api/mail/storage/settings', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
};

export const storagePlansApi = {
  listActive: () => apiRequest('/api/mail/plans'),
  listAdmin: () => apiRequest('/api/mail/plans/admin'),
  create: (payload) =>
    apiRequest('/api/mail/plans', { method: 'POST', body: JSON.stringify(payload) }),
  update: (id, payload) =>
    apiRequest(`/api/mail/plans/${id}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  remove: (id) => apiRequest(`/api/mail/plans/${id}`, { method: 'DELETE' }),
};

export const subscriptionsApi = {
  listAdmins: () => apiRequest('/api/mail/subscriptions/admins'),
  updateTrialSettings: (trialDurationMonths) =>
    apiRequest('/api/mail/subscriptions/settings', {
      method: 'PATCH',
      body: JSON.stringify({ trialDurationMonths }),
    }),
};

export const closedCircuitBillingApi = {
  getPlans: ({ refresh = false } = {}) =>
    apiRequest(refresh ? '/api/billing/plans?refresh=1' : '/api/billing/plans'),
  getTrialSettings: ({ refresh = false } = {}) =>
    apiRequest(refresh ? '/api/billing/trial-settings?refresh=1' : '/api/billing/trial-settings'),
  createCheckoutSession: (payload) =>
    apiRequest('/api/billing/checkout-session', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getCheckoutStatus: (params = {}) => {
    const qs = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && v !== '') qs.set(k, String(v));
    });
    return apiRequest(`/api/billing/checkout-status?${qs.toString()}`);
  },
  syncStatus: () =>
    apiRequest('/api/billing/sync-status', {
      method: 'POST',
    }),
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

  if (!res.ok) {
    const rawText = await res.text().catch(() => '');
    let data = {};
    if (rawText) {
      try {
        data = JSON.parse(rawText);
      } catch {
        data = {};
      }
    }
    const err = new Error(extractErrorMessage(res, rawText, data));
    err.status = res.status;
    err.data = data;
    throw err;
  }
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

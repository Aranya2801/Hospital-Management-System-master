const BASE = import.meta.env.VITE_API_URL || '/api/v1';

// The GitHub Pages build has no server. With VITE_DEMO=1 every call goes to an
// in-browser copy of the API instead (src/demo/server.js).
export const DEMO = import.meta.env.VITE_DEMO === '1';
export const BASE_PATH = import.meta.env.BASE_URL;

let token = localStorage.getItem('mc_token');

export function setToken(t) {
  token = t;
  if (t) localStorage.setItem('mc_token', t);
  else localStorage.removeItem('mc_token');
}

export class ApiError extends Error {
  constructor(status, body) {
    super(body?.error || `Request failed (${status})`);
    this.status = status;
    this.details = body?.details;
  }
}

async function callDemo(method, path, body) {
  const { handle } = await import('./demo/server.js');
  try {
    return await handle(method, path, body, token);
  } catch (e) {
    if (e.status === 401 && token) {
      setToken(null);
      window.location.href = BASE_PATH + 'login';
      return;
    }
    if (e.status) throw new ApiError(e.status, e.body);
    throw e;
  }
}

async function call(method, path, body) {
  if (DEMO) return callDemo(method, path, body);
  const res = await fetch(BASE + path, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && token) {
    setToken(null);
    window.location.href = BASE_PATH + 'login';
    return;
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(res.status, data);
  return data;
}

export const api = {
  get: (p) => call('GET', p),
  post: (p, b) => call('POST', p, b),
  put: (p, b) => call('PUT', p, b),
  patch: (p, b) => call('PATCH', p, b),
  del: (p) => call('DELETE', p),
};

// money is paise on the wire
export const rupees = (paise) =>
  '₹' + ((paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export const istTime = (iso) =>
  new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });

export const todayIST = () =>
  new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

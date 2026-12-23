const API_ORIGIN = import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '');
const BASE = import.meta.env.DEV ? '/api' : API_ORIGIN ? `${API_ORIGIN}/api` : null;

async function request(path, options) {
  if (!BASE) {
    throw new Error('VITE_API_BASE_URL must be set to the backend origin in production.');
  }
  const headers = { ...(options?.headers || {}) };
  if (path.startsWith('/email/') || (path === '/leads' && options?.method === 'POST')) {
    const token = sessionStorage.getItem('emailAdminToken');
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(BASE + path, { ...options, headers });
  const json = await response.json();
  if (!json.success) {
    const error = new Error(json.message);
    error.status = response.status;
    throw error;
  }
  return json.data;
}

export async function api(path, body) {
  const options = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return request(path, options);
}

export const apiGet = (path) => request(path);

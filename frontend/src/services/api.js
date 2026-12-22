const BASE = import.meta.env.VITE_API_URL || 'http://localhost:5000/api';

async function request(path, options) {
  const headers = { ...(options?.headers || {}) };
  if (path.startsWith('/whatsapp/')) {
    const token = sessionStorage.getItem('whatsappAdminToken');
    if (token) headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(BASE + path, { ...options, headers });
  const json = await response.json();
  if (!json.success) throw new Error(json.message);
  return json.data;
}

export async function api(path, body) {
  const options = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  return request(path, options);
}

export const apiGet = (path) => request(path);

import app from '../../src/server/app';

export async function loginAs(email: string, password = 'password123'): Promise<string> {
  const res = await app.request('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    throw new Error(`Test login failed for ${email}: HTTP ${res.status}`);
  }
  const setCookie = res.headers.get('set-cookie');
  if (!setCookie) {
    throw new Error(`No set-cookie header returned for ${email}`);
  }
  // Extract cookie name=value before first ';'
  return setCookie.split(';')[0];
}

export function authHeaders(cookie: string, extra: Record<string, string> = {}): Record<string, string> {
  return {
    ...extra,
    Cookie: cookie,
  };
}

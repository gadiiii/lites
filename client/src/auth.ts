/** Admin sign-in: the token this device keeps, and requests that need it. */
const KEY = 'lites_token';

export const getToken = () => localStorage.getItem(KEY) ?? '';
export const setToken = (token: string) => (token ? localStorage.setItem(KEY, token) : localStorage.removeItem(KEY));

export interface AuthStatus {
  ok: boolean;
  authEnabled: boolean;
  fromEnvironment: boolean;
}

/** Rejects when the server can't be reached. */
export async function checkAuth(): Promise<AuthStatus> {
  const res = await fetch('/api/auth/check', { headers: authHeaders() });
  return await res.json() as AuthStatus;
}

export function authHeaders(): Record<string, string> {
  const token = getToken();
  return token ? { Authorization: `Bearer ${token}` } : {};
}

/** POST as the signed-in admin. */
export function adminPost(path: string, body?: object): Promise<Response> {
  return fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...authHeaders() },
    body: body && JSON.stringify(body),
  });
}

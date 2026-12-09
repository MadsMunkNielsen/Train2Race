// Account flows against the Train2Race server, with everything platform-specific passed in
// (fetch, where the session token is kept), so they can be tested.
//
// Each phone or browser gets an anonymous device account the first time it connects a watch.
// Its session token is the only key, so nothing to sign in to. The plan itself never leaves
// the device; the account only holds the watch connection and synced activities.
// (Older installs may hold a Sign in with Apple session; it keeps working the same way.)

export interface Account {
  userId: string;
  serverUrl: string;
}

export interface AccountDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  getToken: (serverUrl: string) => Promise<string | null>;
  setToken: (serverUrl: string, token: string | null) => Promise<void>;
}

export type AccountErrorCode = 'signed_out' | 'server' | 'network';

export class AccountError extends Error {
  constructor(
    message: string,
    public code: AccountErrorCode,
  ) {
    super(message);
  }
}

interface ServerUser {
  id: string;
}

const clean = (url: string) => url.trim().replace(/\/+$/, '');

async function call<T>(deps: AccountDeps, serverUrl: string, path: string, init: RequestInit = {}, token?: string | null): Promise<T> {
  let res: Response;
  try {
    res = await deps.fetch(`${clean(serverUrl)}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch {
    throw new AccountError(`Can't reach the server at ${clean(serverUrl)}. Check your internet connection and try again.`, 'network');
  }
  if (!res.ok) {
    let body: { error?: string; code?: string } = {};
    try {
      body = await res.json();
    } catch {
      // no body
    }
    const code: AccountErrorCode = res.status === 401 ? 'signed_out' : 'server';
    throw new AccountError(body.error ?? `Server error ${res.status}`, code);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const toAccount = (u: ServerUser, serverUrl: string): Account => ({ userId: u.id, serverUrl: clean(serverUrl) });

/** Who this phone is signed in as, if anyone. A session that ended is forgotten. */
export async function checkAccount(serverUrl: string, deps: AccountDeps): Promise<Account | undefined> {
  const token = await deps.getToken(serverUrl);
  if (!token) return undefined;
  try {
    const body = await call<{ user: ServerUser }>(deps, serverUrl, '/v1/me', {}, token);
    return toAccount(body.user, serverUrl);
  } catch (e) {
    if (e instanceof AccountError && e.code === 'signed_out') {
      await deps.setToken(serverUrl, null);
      return undefined;
    }
    throw e;
  }
}

/** The account this phone is signed in as, or a new device account. */
export async function getOrCreateAccount(serverUrl: string, deps: AccountDeps): Promise<Account> {
  const account = await checkAccount(serverUrl, deps);
  if (account) return account;
  const body = await call<{ token: string; user: ServerUser }>(deps, serverUrl, '/v1/auth/device', { method: 'POST', body: '{}' });
  await deps.setToken(serverUrl, body.token);
  return toAccount(body.user, serverUrl);
}

/** Deletes the account and everything the server keeps for it. */
export async function deleteAccount(serverUrl: string, deps: AccountDeps): Promise<void> {
  const token = await deps.getToken(serverUrl);
  if (!token) throw new AccountError('This phone has no account on the server.', 'signed_out');
  await call(deps, serverUrl, '/v1/account', { method: 'DELETE' }, token);
  await deps.setToken(serverUrl, null);
}

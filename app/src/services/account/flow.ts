// Account flows against the Train2Race server, with everything platform-specific passed in
// (fetch, where the session token is kept), so they can be tested.
//
// Everyone has their own account (email and password). The phone keeps the session token in the
// keychain, so it stays signed in until the person signs out. The account holds the watch
// connection, synced activities and the plan, so the plan follows the account to another phone.
// (Older installs may hold a device or Sign in with Apple session; both keep working.)

export interface Account {
  userId: string;
  serverUrl: string;
  email?: string;
  /** Set for coach accounts: athletes enter it in Settings. A coach sees their athletes' plans, not their own. */
  username?: string;
  /** An athlete's coach (their username). */
  coach?: string;
}

/** An athlete who named this account as their coach. */
export interface Client {
  id: string;
  email?: string;
  name?: string;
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
    public status?: number,
    public body?: unknown,
  ) {
    super(message);
  }
}

interface ServerUser {
  id: string;
  email?: string | null;
  username?: string | null;
  coach?: string | null;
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
    throw new AccountError(body.error ?? `Server error ${res.status}`, code, res.status, body);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const toAccount = (u: ServerUser, serverUrl: string): Account => ({
  userId: u.id,
  serverUrl: clean(serverUrl),
  ...(u.email && { email: u.email }),
  ...(u.username && { username: u.username }),
  ...(u.coach && { coach: u.coach }),
});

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

/**
 * Signs in with email and password, or makes a new account (a coach account with a username).
 * A session this phone already has (a device account from an older version) goes along, so its
 * watch connection moves over.
 */
export async function signIn(
  mode: 'login' | 'signup',
  serverUrl: string,
  email: string,
  password: string,
  deps: AccountDeps,
  username?: string,
): Promise<Account> {
  const old = await deps.getToken(serverUrl);
  const body = await call<{ token: string; user: ServerUser }>(
    deps,
    serverUrl,
    `/v1/auth/${mode}`,
    { method: 'POST', body: JSON.stringify({ email, password, ...(username !== undefined && { username }) }) },
    old,
  );
  await deps.setToken(serverUrl, body.token);
  return toAccount(body.user, serverUrl);
}

/** Ends this phone's session. The server forgetting it is best effort: the phone forgets it anyway. */
export async function signOut(serverUrl: string, deps: AccountDeps): Promise<void> {
  const token = await deps.getToken(serverUrl);
  if (token) await call(deps, serverUrl, '/v1/auth/signout', { method: 'POST', body: '{}' }, token).catch(() => undefined);
  await deps.setToken(serverUrl, null);
}

/** A coach reads and changes an athlete's plan with ?client=. */
const statePath = (client?: string) => (client ? `/v1/state?client=${encodeURIComponent(client)}` : '/v1/state');

export interface Saved<T> {
  data: T | null;
  updatedAt: string | null;
}

/** The plan the account (or a coach's athlete) saved, and when (data is null if it never saved one). */
export async function loadState<T>(serverUrl: string, deps: AccountDeps, client?: string): Promise<Saved<T>> {
  return call(deps, serverUrl, statePath(client), {}, await deps.getToken(serverUrl));
}

/**
 * Saves the plan, but only if nobody else saved since base (the updatedAt this phone last saw, null
 * for none): otherwise nothing is saved and the other save comes back as conflict.
 */
export async function saveState<T>(
  serverUrl: string,
  data: T,
  base: string | null,
  deps: AccountDeps,
  client?: string,
): Promise<{ updatedAt: string } | { conflict: Saved<T> }> {
  try {
    return await call(deps, serverUrl, statePath(client), { method: 'PUT', body: JSON.stringify({ data, base }) }, await deps.getToken(serverUrl));
  } catch (e) {
    if (e instanceof AccountError && e.status === 409) return { conflict: (e.body as { current: Saved<T> }).current };
    throw e;
  }
}

/** Makes a coach (by username) the athlete's coach, or removes the coach (null). */
export async function setCoach(serverUrl: string, username: string | null, deps: AccountDeps): Promise<Account> {
  const init = username === null ? { method: 'DELETE' } : { method: 'PUT', body: JSON.stringify({ username }) };
  const body = await call<{ user: ServerUser }>(deps, serverUrl, '/v1/account/coach', init, await deps.getToken(serverUrl));
  return toAccount(body.user, serverUrl);
}

/** A coach's athletes. */
export async function listClients(serverUrl: string, deps: AccountDeps): Promise<Client[]> {
  const body = await call<{ clients: { id: string; email: string | null; name: string | null }[] }>(deps, serverUrl, '/v1/coach/clients', {}, await deps.getToken(serverUrl));
  return body.clients.map((c) => ({ id: c.id, ...(c.email && { email: c.email }), ...(c.name && { name: c.name }) }));
}

/** Changes the password (other phones are signed out by the server). */
export async function changePassword(serverUrl: string, password: string, newPassword: string, deps: AccountDeps): Promise<void> {
  await call(deps, serverUrl, '/v1/account/password', { method: 'POST', body: JSON.stringify({ password, newPassword }) }, await deps.getToken(serverUrl));
}

/** Changes the email the account logs in with. */
export async function changeEmail(serverUrl: string, email: string, password: string, deps: AccountDeps): Promise<Account> {
  const body = await call<{ user: ServerUser }>(deps, serverUrl, '/v1/account/email', { method: 'POST', body: JSON.stringify({ email, password }) }, await deps.getToken(serverUrl));
  return toAccount(body.user, serverUrl);
}

/** Deletes the account and everything the server keeps for it. */
export async function deleteAccount(serverUrl: string, deps: AccountDeps): Promise<void> {
  const token = await deps.getToken(serverUrl);
  if (!token) throw new AccountError('This phone has no account on the server.', 'signed_out');
  await call(deps, serverUrl, '/v1/account', { method: 'DELETE' }, token);
  await deps.setToken(serverUrl, null);
}

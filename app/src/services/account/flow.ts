// Account flows against the Train2Race server, with everything platform-specific passed in
// (fetch, Apple's sign-in sheet, where the session token is kept), so they can be tested.
//
// Sign in with Apple:
//   1. ask the server for a one-time nonce;
//   2. show Apple's sign-in sheet with that nonce (Apple puts it in the identity token);
//   3. send the identity token to the server, which checks it and returns a session token.
// If this phone still has a device token from before Sign in with Apple, it is sent along,
// so the server turns that account (and its watch connection) into the Apple account.

export interface Account {
  userId: string;
  name?: string;
  email?: string;
  kind: 'apple' | 'dev';
  serverUrl: string;
}

export interface AppleCredential {
  identityToken: string | null;
  authorizationCode: string | null;
  fullName?: { givenName?: string | null; familyName?: string | null } | null;
  email?: string | null;
}

export interface AccountDeps {
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  /** Shows Apple's sign-in sheet. Rejects with code ERR_REQUEST_CANCELED when the user cancels. */
  appleSignIn: (nonce: string) => Promise<AppleCredential>;
  getToken: (serverUrl: string) => Promise<string | null>;
  setToken: (serverUrl: string, token: string | null) => Promise<void>;
}

export type AccountErrorCode = 'cancelled' | 'signed_out' | 'apple_required' | 'server' | 'network';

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
  name: string | null;
  email: string | null;
  appleLinked: boolean;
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
    const code: AccountErrorCode = body.code === 'apple_required' ? 'apple_required' : res.status === 401 ? 'signed_out' : 'server';
    throw new AccountError(body.error ?? `Server error ${res.status}`, code);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

const toAccount = (u: ServerUser, serverUrl: string, kind: Account['kind']): Account => ({
  userId: u.id,
  name: u.name ?? undefined,
  email: u.email ?? undefined,
  kind,
  serverUrl: clean(serverUrl),
});

export async function signInWithApple(serverUrl: string, deps: AccountDeps): Promise<Account> {
  const { nonce } = await call<{ nonce: string }>(deps, serverUrl, '/v1/auth/apple/nonce', { method: 'POST', body: '{}' });
  let cred: AppleCredential;
  try {
    cred = await deps.appleSignIn(nonce);
  } catch (e) {
    if ((e as { code?: string })?.code === 'ERR_REQUEST_CANCELED') throw new AccountError('Sign in was cancelled.', 'cancelled');
    throw new AccountError(`Sign in with Apple failed: ${(e as Error)?.message ?? e}`, 'server');
  }
  if (!cred.identityToken) throw new AccountError('Apple did not return a sign-in token. Try again.', 'server');
  const previous = await deps.getToken(serverUrl);
  const body = await call<{ token: string; user: ServerUser }>(
    deps,
    serverUrl,
    '/v1/auth/apple',
    {
      method: 'POST',
      body: JSON.stringify({
        identityToken: cred.identityToken,
        nonce,
        authorizationCode: cred.authorizationCode ?? undefined,
        // Apple shares the name and email only the first time someone signs in to the app.
        fullName: cred.fullName ?? undefined,
        email: cred.email ?? undefined,
      }),
    },
    previous,
  );
  await deps.setToken(serverUrl, body.token);
  return toAccount(body.user, serverUrl, 'apple');
}

/** Development servers only (DEV_LOGIN=1): sign in without Apple, e.g. from the web build. */
export async function signInDev(serverUrl: string, deps: AccountDeps): Promise<Account> {
  const body = await call<{ token: string; user: ServerUser }>(deps, serverUrl, '/v1/auth/dev', { method: 'POST', body: JSON.stringify({ devId: 'developer' }) }).catch((e) => {
    if (e instanceof AccountError && e.code === 'server') {
      throw new AccountError('This server does not allow developer sign-in (set DEV_LOGIN=1 on a development server).', 'server');
    }
    throw e;
  });
  await deps.setToken(serverUrl, body.token);
  return toAccount(body.user, serverUrl, 'dev');
}

/** Who this phone is signed in as, or why it isn't. */
export async function checkAccount(serverUrl: string, deps: AccountDeps): Promise<{ account?: Account; needsAppleSignIn: boolean }> {
  const token = await deps.getToken(serverUrl);
  if (!token) return { needsAppleSignIn: false };
  try {
    const body = await call<{ user: ServerUser; needsAppleSignIn: boolean }>(deps, serverUrl, '/v1/me', {}, token);
    if (body.needsAppleSignIn) return { needsAppleSignIn: true };
    return { account: toAccount(body.user, serverUrl, body.user.appleLinked ? 'apple' : 'dev'), needsAppleSignIn: false };
  } catch (e) {
    if (e instanceof AccountError && e.code === 'signed_out') {
      await deps.setToken(serverUrl, null);
      return { needsAppleSignIn: false };
    }
    throw e;
  }
}

export async function signOut(serverUrl: string, deps: AccountDeps): Promise<void> {
  const token = await deps.getToken(serverUrl);
  try {
    if (token) await call(deps, serverUrl, '/v1/auth/signout', { method: 'POST', body: '{}' }, token);
  } catch {
    // Signed out on this phone either way.
  } finally {
    await deps.setToken(serverUrl, null);
  }
}

/** Deletes the account and everything the server keeps for it. */
export async function deleteAccount(serverUrl: string, deps: AccountDeps): Promise<void> {
  const token = await deps.getToken(serverUrl);
  if (!token) throw new AccountError('Sign in first.', 'signed_out');
  await call(deps, serverUrl, '/v1/account', { method: 'DELETE' }, token);
  await deps.setToken(serverUrl, null);
}

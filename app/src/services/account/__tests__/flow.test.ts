import { describe, expect, it } from 'vitest';
import { AccountError, checkAccount, deleteAccount, signInWithApple, signOut } from '../flow';
import type { AccountDeps, AppleCredential } from '../flow';

const SERVER = 'https://train2race.example.com/';

/** A fake Train2Race server and phone: records requests, keeps one token like the keychain. */
function setup(opts: { apple?: () => Promise<AppleCredential>; me?: { status: number; body: unknown }; down?: boolean } = {}) {
  const requests: { method: string; path: string; auth?: string; body?: any }[] = [];
  let token: string | null = null;
  const nonces: string[] = [];
  const deps: AccountDeps = {
    fetch: async (url, init = {}) => {
      if (opts.down) throw new TypeError('Network request failed');
      const path = url.replace('https://train2race.example.com', '');
      const auth = (init.headers as Record<string, string>)?.Authorization;
      requests.push({ method: init.method ?? 'GET', path, auth, body: init.body ? JSON.parse(String(init.body)) : undefined });
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/v1/auth/apple/nonce') return json(200, { nonce: 'n-1', expiresAt: 0 });
      if (path === '/v1/auth/apple') return json(200, { token: 'session-2', user: { id: 'u-1', name: 'Ada Lovelace', email: 'ada@privaterelay.appleid.com', appleLinked: true } });
      if (path === '/v1/me') return json(opts.me?.status ?? 200, opts.me?.body ?? { user: { id: 'u-1', name: 'Ada', email: null, appleLinked: true }, needsAppleSignIn: false });
      if (path === '/v1/auth/signout') return new Response(null, { status: 500 });
      if (path === '/v1/account') return new Response(null, { status: 204 });
      return json(404, {});
    },
    appleSignIn: async (nonce) => {
      nonces.push(nonce);
      return opts.apple ? opts.apple() : { identityToken: 'apple.jwt', authorizationCode: 'code-1', fullName: { givenName: 'Ada', familyName: 'Lovelace' }, email: 'ada@privaterelay.appleid.com' };
    },
    getToken: async () => token,
    setToken: async (_url, t) => {
      token = t;
    },
  };
  return { deps, requests, nonces, token: () => token, setTokenNow: (t: string) => (token = t) };
}

describe('Sign in with Apple in the app', () => {
  it('uses the server nonce, sends the old device token along, and keeps the new session', async () => {
    const t = setup();
    t.setTokenNow('old-device-token');
    const account = await signInWithApple(SERVER, t.deps);
    expect(t.nonces).toEqual(['n-1']);
    const signIn = t.requests.find((r) => r.path === '/v1/auth/apple')!;
    expect(signIn.auth).toBe('Bearer old-device-token');
    expect(signIn.body).toEqual({
      identityToken: 'apple.jwt',
      nonce: 'n-1',
      authorizationCode: 'code-1',
      fullName: { givenName: 'Ada', familyName: 'Lovelace' },
      email: 'ada@privaterelay.appleid.com',
    });
    expect(t.token()).toBe('session-2');
    expect(account).toEqual({ userId: 'u-1', name: 'Ada Lovelace', email: 'ada@privaterelay.appleid.com', kind: 'apple', serverUrl: 'https://train2race.example.com' });
  });

  it('treats a closed Apple sheet as cancelled and keeps the phone as it was', async () => {
    const t = setup({ apple: () => Promise.reject(Object.assign(new Error('canceled'), { code: 'ERR_REQUEST_CANCELED' })) });
    await expect(signInWithApple(SERVER, t.deps)).rejects.toMatchObject({ code: 'cancelled' });
    expect(t.token()).toBeNull();
    expect(t.requests.some((r) => r.path === '/v1/auth/apple')).toBe(false);
  });

  it('says when the server cannot be reached', async () => {
    const t = setup({ down: true });
    const err = await signInWithApple(SERVER, t.deps).catch((e) => e);
    expect(err).toBeInstanceOf(AccountError);
    expect(err.code).toBe('network');
    expect(err.message).toMatch(/train2race\.example\.com/);
  });

  it('notices a device account that still needs Sign in with Apple, and a session that ended', async () => {
    const legacy = setup({ me: { status: 200, body: { user: { id: 'u-0', name: null, email: null, appleLinked: false }, needsAppleSignIn: true } } });
    legacy.setTokenNow('old-device-token');
    expect(await checkAccount(SERVER, legacy.deps)).toEqual({ needsAppleSignIn: true });

    const ended = setup({ me: { status: 401, body: { error: 'Unauthorized', code: 'signed_out' } } });
    ended.setTokenNow('expired');
    expect(await checkAccount(SERVER, ended.deps)).toEqual({ needsAppleSignIn: false });
    expect(ended.token()).toBeNull();

    const fresh = setup();
    expect(await checkAccount(SERVER, fresh.deps)).toEqual({ needsAppleSignIn: false });
    expect(fresh.requests).toHaveLength(0);
  });

  it('signs out on the phone even if the server fails, and deletes the account with the session', async () => {
    const t = setup();
    t.setTokenNow('session-2');
    await signOut(SERVER, t.deps);
    expect(t.token()).toBeNull();

    t.setTokenNow('session-3');
    await deleteAccount(SERVER, t.deps);
    expect(t.requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/v1/account', auth: 'Bearer session-3' });
    expect(t.token()).toBeNull();
    await expect(deleteAccount(SERVER, t.deps)).rejects.toMatchObject({ code: 'signed_out' });
  });
});

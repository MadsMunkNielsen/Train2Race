import { describe, expect, it } from 'vitest';
import { AccountError, checkAccount, deleteAccount, getOrCreateAccount } from '../flow';
import type { AccountDeps } from '../flow';

const SERVER = 'https://train2race.example.com/';

/** A fake Train2Race server and phone: records requests, keeps one token like the keychain. */
function setup(opts: { me?: { status: number; body: unknown }; down?: boolean } = {}) {
  const requests: { method: string; path: string; auth?: string }[] = [];
  let token: string | null = null;
  const deps: AccountDeps = {
    fetch: async (url, init = {}) => {
      if (opts.down) throw new TypeError('Network request failed');
      const path = url.replace('https://train2race.example.com', '');
      const auth = (init.headers as Record<string, string>)?.Authorization;
      requests.push({ method: init.method ?? 'GET', path, auth });
      const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/v1/auth/device') return json(200, { token: 'device-1', user: { id: 'u-new' } });
      if (path === '/v1/me') return json(opts.me?.status ?? 200, opts.me?.body ?? { user: { id: 'u-1' } });
      if (path === '/v1/account') return new Response(null, { status: 204 });
      return json(404, {});
    },
    getToken: async () => token,
    setToken: async (_url, t) => {
      token = t;
    },
  };
  return { deps, requests, token: () => token, setTokenNow: (t: string) => (token = t) };
}

describe('device account in the app', () => {
  it('creates a device account on first use and keeps its session', async () => {
    const t = setup();
    expect(await getOrCreateAccount(SERVER, t.deps)).toEqual({ userId: 'u-new', serverUrl: 'https://train2race.example.com' });
    expect(t.token()).toBe('device-1');
    expect(t.requests.map((r) => r.path)).toEqual(['/v1/auth/device']);
  });

  it('keeps the account this phone already has', async () => {
    const t = setup();
    t.setTokenNow('session-2');
    expect(await getOrCreateAccount(SERVER, t.deps)).toEqual({ userId: 'u-1', serverUrl: 'https://train2race.example.com' });
    expect(t.requests).toEqual([{ method: 'GET', path: '/v1/me', auth: 'Bearer session-2' }]);
  });

  it('replaces a session that ended with a new device account', async () => {
    const t = setup({ me: { status: 401, body: { error: 'Unauthorized', code: 'signed_out' } } });
    t.setTokenNow('expired');
    expect(await checkAccount(SERVER, t.deps)).toBeUndefined();
    expect(t.token()).toBeNull();
    t.setTokenNow('expired');
    expect((await getOrCreateAccount(SERVER, t.deps)).userId).toBe('u-new');
    expect(t.token()).toBe('device-1');
  });

  it('says when the server cannot be reached', async () => {
    const t = setup({ down: true });
    const err = await getOrCreateAccount(SERVER, t.deps).catch((e) => e);
    expect(err).toBeInstanceOf(AccountError);
    expect(err.code).toBe('network');
    expect(err.message).toMatch(/train2race\.example\.com/);
  });

  it('deletes the account with the session', async () => {
    const t = setup();
    t.setTokenNow('session-3');
    await deleteAccount(SERVER, t.deps);
    expect(t.requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/v1/account', auth: 'Bearer session-3' });
    expect(t.token()).toBeNull();
    await expect(deleteAccount(SERVER, t.deps)).rejects.toMatchObject({ code: 'signed_out' });
  });
});

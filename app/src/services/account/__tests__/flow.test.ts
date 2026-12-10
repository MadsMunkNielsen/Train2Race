import { describe, expect, it } from 'vitest';
import { AccountError, checkAccount, deleteAccount, listClients, loadState, saveState, setCoach, signIn, signOut } from '../flow';
import type { AccountDeps } from '../flow';

const SERVER = 'https://train2race.example.com/';

/** A fake Train2Race server and phone: records requests, keeps one token like the keychain. */
function setup(opts: { me?: { status: number; body: unknown }; login?: { status: number; body: unknown }; down?: boolean } = {}) {
  const requests: { method: string; path: string; auth?: string; body?: unknown }[] = [];
  let token: string | null = null;
  let saved: unknown = null;
  let savedAt: string | null = null;
  let saves = 0;
  const deps: AccountDeps = {
    fetch: async (url, init = {}) => {
      if (opts.down) throw new TypeError('Network request failed');
      const path = url.replace('https://train2race.example.com', '');
      const auth = (init.headers as Record<string, string>)?.Authorization;
      const body = init.body ? JSON.parse(String(init.body)) : undefined;
      requests.push({ method: init.method ?? 'GET', path, auth, ...(body !== undefined && { body }) });
      const json = (status: number, b: unknown) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
      if (path === '/v1/auth/login') return json(opts.login?.status ?? 200, opts.login?.body ?? { token: 'session-login', user: { id: 'u-1', email: body.email } });
      if (path === '/v1/auth/signup') return json(200, { token: 'session-signup', user: { id: 'u-new', email: body.email } });
      if (path === '/v1/me') return json(opts.me?.status ?? 200, opts.me?.body ?? { user: { id: 'u-1' } });
      // One plan whoever asks (?client= or not); saved only on top of the last save.
      if (path.startsWith('/v1/state') && init.method === 'PUT') {
        if (body.base !== savedAt) return json(409, { error: 'The plan was changed elsewhere.', current: { data: saved, updatedAt: savedAt } });
        saved = body.data;
        savedAt = `2026-12-09T20:00:0${saves++}.000Z`;
        return json(200, { updatedAt: savedAt });
      }
      if (path.startsWith('/v1/state')) return json(200, { data: saved, updatedAt: savedAt });
      if (path === '/v1/account/coach') return json(200, { user: { id: 'u-1', email: 'ann@example.com', coach: init.method === 'PUT' ? body.username : null } });
      if (path === '/v1/coach/clients') return json(200, { clients: [{ id: 'u-2', email: 'ann@example.com', name: null }] });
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

describe('accounts in the app', () => {
  it('logs in and keeps the session like the keychain does', async () => {
    const t = setup();
    expect(await signIn('login', SERVER, 'ada@example.com', 'secret pw', t.deps)).toEqual({ userId: 'u-1', serverUrl: 'https://train2race.example.com', email: 'ada@example.com' });
    expect(t.token()).toBe('session-login');
    expect(t.requests).toEqual([{ method: 'POST', path: '/v1/auth/login', auth: undefined, body: { email: 'ada@example.com', password: 'secret pw' } }]);
  });

  it('sends an older device session along when signing up, so its watch moves over', async () => {
    const t = setup();
    t.setTokenNow('device-1');
    expect((await signIn('signup', SERVER, 'new@example.com', 'secret pw', t.deps)).userId).toBe('u-new');
    expect(t.requests[0]).toMatchObject({ path: '/v1/auth/signup', auth: 'Bearer device-1' });
    expect(t.token()).toBe('session-signup');
  });

  it('shows the server\'s reason when signing in fails, and keeps no token', async () => {
    const t = setup({ login: { status: 401, body: { error: 'Wrong email or password.' } } });
    await expect(signIn('login', SERVER, 'ada@example.com', 'nope', t.deps)).rejects.toThrow('Wrong email or password.');
    expect(t.token()).toBeNull();
  });

  it('forgets a session that ended', async () => {
    const t = setup({ me: { status: 401, body: { error: 'Unauthorized', code: 'signed_out' } } });
    t.setTokenNow('expired');
    expect(await checkAccount(SERVER, t.deps)).toBeUndefined();
    expect(t.token()).toBeNull();
  });

  it('says when the server cannot be reached', async () => {
    const t = setup({ down: true });
    const err = await signIn('login', SERVER, 'a@b.co', 'secret pw', t.deps).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AccountError);
    expect((err as AccountError).code).toBe('network');
    expect((err as AccountError).message).toMatch(/train2race\.example\.com/);
  });

  it('saves and loads the plan with the session', async () => {
    const t = setup();
    t.setTokenNow('session-4');
    expect(await saveState(SERVER, { done: { a: true } }, null, t.deps)).toEqual({ updatedAt: '2026-12-09T20:00:00.000Z' });
    expect(t.requests.at(-1)).toMatchObject({ method: 'PUT', path: '/v1/state', auth: 'Bearer session-4', body: { data: { done: { a: true } }, base: null } });
    expect(await loadState(SERVER, t.deps)).toEqual({ data: { done: { a: true } }, updatedAt: '2026-12-09T20:00:00.000Z' });
  });

  it('hands back the newer save instead of overwriting it', async () => {
    const t = setup();
    t.setTokenNow('session-6');
    await saveState(SERVER, { done: { a: true } }, null, t.deps);
    expect(await saveState(SERVER, { done: {} }, null, t.deps)).toEqual({ conflict: { data: { done: { a: true } }, updatedAt: '2026-12-09T20:00:00.000Z' } });
    expect(await saveState(SERVER, { done: { b: true } }, '2026-12-09T20:00:00.000Z', t.deps)).toEqual({ updatedAt: '2026-12-09T20:00:01.000Z' });
  });

  it('names a coach, and a coach lists athletes and opens their plan', async () => {
    const t = setup();
    t.setTokenNow('session-7');
    expect(await signIn('signup', SERVER, 'kim@example.com', 'secret pw', t.deps, 'kim')).toMatchObject({ userId: 'u-new' });
    expect(t.requests.at(-1)).toMatchObject({ path: '/v1/auth/signup', body: { email: 'kim@example.com', password: 'secret pw', username: 'kim' } });
    expect(await setCoach(SERVER, 'kim', t.deps)).toMatchObject({ coach: 'kim' });
    expect(t.requests.at(-1)).toMatchObject({ method: 'PUT', path: '/v1/account/coach', body: { username: 'kim' } });
    expect((await setCoach(SERVER, null, t.deps)).coach).toBeUndefined();
    expect(t.requests.at(-1)).toMatchObject({ method: 'DELETE', path: '/v1/account/coach' });
    expect(await listClients(SERVER, t.deps)).toEqual([{ id: 'u-2', email: 'ann@example.com' }]);
    await loadState(SERVER, t.deps, 'u-2');
    await saveState(SERVER, { planInput: {} }, null, t.deps, 'u-2');
    expect(t.requests.slice(-2).map((r) => r.path)).toEqual(['/v1/state?client=u-2', '/v1/state?client=u-2']);
  });

  it('signs out even when the server cannot be reached', async () => {
    const t = setup({ down: true });
    t.setTokenNow('session-5');
    await signOut(SERVER, t.deps);
    expect(t.token()).toBeNull();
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

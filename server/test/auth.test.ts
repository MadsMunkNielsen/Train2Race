import { createHash, generateKeyPairSync } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { exportJWK, generateKeyPair, jwtVerify, importSPKI, SignJWT } from 'jose';
type KeyLike = CryptoKey;
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import type { Store } from '../src/store.js';
import { openTestStore } from './db.js';

let clock = Date.parse('2026-12-11T09:00:00Z');
const sec = Math.floor(clock / 1000);
const BUNDLE = 'com.example.runplan';
const KEYS_URL = 'https://appleid.apple.com/auth/keys';

// The Apple key that signs identity tokens, and a second one Apple "rotates" to.
let appleKey: KeyLike;
let rotatedKey: KeyLike;
let jwks: { keys: object[] };
let keyFetches = 0;
const calls: { url: string; body?: string }[] = [];

// Our own Sign in with Apple key (.p8), used to sign the client secret.
const p8 = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const P8_PEM = p8.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const P8_PUBLIC = p8.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const fakeApple = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
  const url = String(input);
  calls.push({ url, body: typeof init?.body === 'string' ? init.body : undefined });
  if (url === KEYS_URL) {
    keyFetches++;
    return json(200, jwks);
  }
  if (url === 'https://appleid.apple.com/auth/token') return json(200, { refresh_token: 'apple-refresh-1', access_token: 'x', id_token: 'y' });
  if (url === 'https://appleid.apple.com/auth/revoke') return new Response(null, { status: 200 });
  if (url.endsWith('/wellness-api/rest/user/registration')) return new Response(null, { status: 204 });
  return json(404, {});
};

async function identityToken(opts: { sub: string; nonce?: string; aud?: string; iss?: string; exp?: number; email?: string; key?: KeyLike; kid?: string }) {
  return new SignJWT({ nonce: opts.nonce, email: opts.email, email_verified: 'true', is_private_email: 'false' })
    .setProtectedHeader({ alg: 'RS256', kid: opts.kid ?? 'apple-1' })
    .setIssuer(opts.iss ?? 'https://appleid.apple.com')
    .setAudience(opts.aud ?? BUNDLE)
    .setSubject(opts.sub)
    .setIssuedAt(sec - 10)
    .setExpirationTime(opts.exp ?? sec + 600)
    .sign(opts.key ?? appleKey);
}

describe('Sign in with Apple', () => {
  let server: Server;
  let base = '';
  let store: Store;
  const cfg = loadConfig({
    PUBLIC_BASE_URL: 'https://train2race.example.com',
    GARMIN_CLIENT_ID: 'client',
    GARMIN_CLIENT_SECRET: 'secret',
    APPLE_TEAM_ID: 'TEAM123456',
    APPLE_KEY_ID: 'KEY1234567',
    APPLE_PRIVATE_KEY: P8_PEM.replace(/\n/g, '\\n'),
    TOKEN_ENCRYPTION_KEY: 'test-key',
  } as NodeJS.ProcessEnv);

  const post = (path: string, body: unknown, token?: string) =>
    fetch(base + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  const get = (path: string, token: string) => fetch(base + path, { headers: { Authorization: `Bearer ${token}` } });
  const nonce = async () => ((await (await post('/v1/auth/apple/nonce', {})).json()) as { nonce: string }).nonce;
  const signIn = async (sub: string, extra: Record<string, unknown> = {}, token?: string) => {
    const n = await nonce();
    return post('/v1/auth/apple', { identityToken: await identityToken({ sub, nonce: n, email: `${sub}@privaterelay.appleid.com` }), nonce: n, ...extra }, token);
  };

  beforeAll(async () => {
    const first = await generateKeyPair('RS256');
    appleKey = first.privateKey;
    const second = await generateKeyPair('RS256');
    rotatedKey = second.privateKey;
    jwks = { keys: [{ ...(await exportJWK(first.publicKey)), kid: 'apple-1', alg: 'RS256', use: 'sig' }] };
    (globalThis as any).__rotated = { ...(await exportJWK(second.publicKey)), kid: 'apple-2', alg: 'RS256', use: 'sig' };

    store = await openTestStore({ encryptionKey: 'test-key' });
    const app = createApp({ cfg, store, fetchFn: fakeApple, now: () => clock, log: () => undefined });
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    server.close();
    await store.close();
  });

  let ada = '';
  let adaId = '';

  it('signs in with a valid identity token and a server nonce', async () => {
    const res = await signIn('apple-ada', { fullName: { givenName: 'Ada', familyName: 'Lovelace' } });
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    ada = body.token;
    adaId = body.user.id;
    expect(body.user).toMatchObject({ name: 'Ada Lovelace', email: 'apple-ada@privaterelay.appleid.com', appleLinked: true });
    const me = (await (await get('/v1/me', ada)).json()) as any;
    expect(me).toMatchObject({ user: { id: adaId, appleLinked: true } });
    // the session token is stored only as a hash
    const { rows } = await store.sql.query('SELECT token_hash FROM sessions');
    expect(rows.map((r) => r.token_hash)).toContain(createHash('sha256').update(ada).digest('hex'));
    expect(rows.map((r) => r.token_hash)).not.toContain(ada);
  });

  it('finds the same account on the next sign-in and keeps the name Apple only sends once', async () => {
    const body = (await (await signIn('apple-ada')).json()) as any;
    expect(body.user).toMatchObject({ id: adaId, name: 'Ada Lovelace' });
    expect(body.token).not.toBe(ada);
  });

  it('refuses replayed nonces, wrong audiences and issuers, expired tokens and nonce mismatches', async () => {
    const n = await nonce();
    const token = await identityToken({ sub: 'apple-x', nonce: n });
    expect((await post('/v1/auth/apple', { identityToken: token, nonce: n })).status).toBe(200);
    expect((await post('/v1/auth/apple', { identityToken: token, nonce: n })).status).toBe(401); // replay

    const n2 = await nonce();
    expect((await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-x', nonce: n2, aud: 'com.someone.else' }), nonce: n2 })).status).toBe(401);
    expect((await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-x', nonce: n2, iss: 'https://evil.example' }), nonce: n2 })).status).toBe(401);
    expect((await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-x', nonce: n2, exp: sec - 60 }), nonce: n2 })).status).toBe(401);
    expect((await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-x', nonce: 'made-up' }), nonce: n2 })).status).toBe(401);
    expect((await post('/v1/auth/apple', { identityToken: 'not-a-jwt', nonce: n2 })).status).toBe(401);
    expect((await post('/v1/auth/apple', { nonce: n2 })).status).toBe(400);
  });

  it('accepts the SHA-256 of the nonce, as some Apple sign-in libraries send it', async () => {
    const n = await nonce();
    const hashed = createHash('sha256').update(n).digest('hex');
    const res = await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-h', nonce: hashed }), nonce: n });
    expect(res.status).toBe(200);
  });

  it('fetches Apple keys again when Apple signs with a new key', async () => {
    const before = keyFetches;
    jwks.keys.push((globalThis as any).__rotated);
    const n = await nonce();
    const res = await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-r', nonce: n, key: rotatedKey, kid: 'apple-2' }), nonce: n });
    expect(res.status).toBe(200);
    expect(keyFetches).toBe(before + 1);
    // a key Apple never published is refused
    const n2 = await nonce();
    const stranger = (await generateKeyPair('RS256')).privateKey;
    expect((await post('/v1/auth/apple', { identityToken: await identityToken({ sub: 'apple-r', nonce: n2, key: stranger, kid: 'apple-9' }), nonce: n2 })).status).toBe(401);
  });

  it('turns a device account into the Apple account, keeping Garmin', async () => {
    const legacy = await store.createUser();
    await store.importSessionHash(legacy.id, createHash('sha256').update('old-device-token').digest('hex'));
    await store.putLink({
      appUserId: legacy.id,
      garminUserId: 'garmin-legacy',
      accessToken: 'a',
      refreshToken: 'r',
      accessTokenExpiresAt: clock + 3600_000,
      refreshTokenExpiresAt: clock + 86_400_000,
      permissions: ['WORKOUT_IMPORT'],
      connectedAt: '2026-11-01T00:00:00.000Z',
    });
    expect(((await (await get('/v1/watch/garmin/status', 'old-device-token')).json()) as any).connected).toBe(true);

    const body = (await (await signIn('apple-grace', {}, 'old-device-token')).json()) as any;
    expect(body.user.id).toBe(legacy.id);
    const status = (await (await get('/v1/watch/garmin/status', body.token)).json()) as any;
    expect(status.connected).toBe(true);
  });

  it('merges a device account into an Apple account that already exists', async () => {
    const legacy = await store.createUser();
    await store.importSessionHash(legacy.id, createHash('sha256').update('second-device').digest('hex'));
    await store.putCorosLink({ appUserId: legacy.id, accessToken: 'c', refreshToken: 'cr', accessTokenExpiresAt: clock + 3600_000, connectedAt: '2026-11-02T00:00:00.000Z' });
    await store.upsertActivity(`coros:${legacy.id}`, { id: 'coros-1', source: 'coros', date: '2026-12-01', startTime: '2026-12-01T07:00:00', distanceM: 5000, durationS: 1500 });

    const body = (await (await signIn('apple-ada', {}, 'second-device')).json()) as any;
    expect(body.user.id).toBe(adaId);
    expect(await store.getCorosLink(adaId)).toBeDefined();
    expect(await store.listActivities(`coros:${adaId}`, '2026-01-01')).toHaveLength(1);
    expect(await store.getUser(legacy.id)).toBeUndefined();
    expect((await get('/v1/me', 'second-device')).status).toBe(401);
  });

  it('signs out', async () => {
    const body = (await (await signIn('apple-ada')).json()) as any;
    expect((await post('/v1/auth/signout', {}, body.token)).status).toBe(204);
    expect((await get('/v1/me', body.token)).status).toBe(401);
    expect((await get('/v1/me', ada)).status).toBe(200); // other devices stay signed in
  });

  it('keeps an Apple refresh token, encrypted, and revokes it when the account is deleted', async () => {
    calls.length = 0;
    const body = (await (await signIn('apple-del', { authorizationCode: 'one-time-code' })).json()) as any;
    const exchange = calls.find((c) => c.url === 'https://appleid.apple.com/auth/token')!;
    const form = new URLSearchParams(exchange.body);
    expect(form.get('code')).toBe('one-time-code');
    expect(form.get('client_id')).toBe(BUNDLE);
    const secret = await jwtVerify(form.get('client_secret')!, await importSPKI(P8_PUBLIC, 'ES256'), { audience: 'https://appleid.apple.com', issuer: 'TEAM123456' });
    expect(secret.payload.sub).toBe(BUNDLE);
    expect(secret.protectedHeader.kid).toBe('KEY1234567');

    const { rows } = await store.sql.query('SELECT apple_refresh FROM users WHERE id = $1', [body.user.id]);
    expect(rows[0].apple_refresh).toMatch(/^enc:v1:/);
    expect(await store.getAppleRefreshToken(body.user.id)).toBe('apple-refresh-1');

    await store.putLink({
      appUserId: body.user.id,
      garminUserId: 'garmin-del',
      accessToken: 'a',
      refreshToken: 'r',
      accessTokenExpiresAt: clock + 3600_000,
      refreshTokenExpiresAt: clock + 86_400_000,
      permissions: [],
      connectedAt: '2026-11-01T00:00:00.000Z',
    });
    await store.upsertActivity('garmin-del', { id: 'garmin-9', source: 'garmin', date: '2026-12-02', startTime: '2026-12-02T07:00:00', distanceM: 8000, durationS: 2400 });

    calls.length = 0;
    const del = await fetch(base + '/v1/account', { method: 'DELETE', headers: { Authorization: `Bearer ${body.token}` } });
    expect(del.status).toBe(204);
    expect(calls.some((c) => c.url.endsWith('/wellness-api/rest/user/registration'))).toBe(true);
    const revoke = calls.find((c) => c.url === 'https://appleid.apple.com/auth/revoke')!;
    expect(new URLSearchParams(revoke.body).get('token')).toBe('apple-refresh-1');
    expect(await store.getUser(body.user.id)).toBeUndefined();
    expect(await store.listActivities('garmin-del', '2026-01-01')).toHaveLength(0);
    expect((await get('/v1/me', body.token)).status).toBe(401);
  });

  it('sends no CORS headers to web origins it does not know', async () => {
    const res = await fetch(base + '/v1/auth/apple/nonce', { method: 'POST', headers: { Origin: 'https://evil.example' } });
    expect(res.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('has no developer sign-in unless DEV_LOGIN is set', async () => {
    expect((await post('/v1/auth/dev', {})).status).toBe(404);
  });

  it('signs up and logs in with email and password, each person in their own account', async () => {
    const a = await post('/v1/auth/signup', { email: ' Runner@Example.com ', password: 'long enough' });
    expect(a.status).toBe(200);
    const ab = (await a.json()) as any;
    expect(ab.user.email).toBe('runner@example.com');
    expect(((await (await get('/v1/me', ab.token)).json()) as any).user.id).toBe(ab.user.id);
    // Same email again, any case: refused.
    expect((await post('/v1/auth/signup', { email: 'RUNNER@example.com', password: 'another one' })).status).toBe(409);
    // Weak input.
    expect((await post('/v1/auth/signup', { email: 'not-an-email', password: 'long enough' })).status).toBe(400);
    expect((await post('/v1/auth/signup', { email: 'b@example.com', password: 'short' })).status).toBe(400);
    // A second person gets a second account.
    const b = (await (await post('/v1/auth/signup', { email: 'b@example.com', password: 'password b' })).json()) as any;
    expect(b.user.id).not.toBe(ab.user.id);
    // Logging in finds the account; a wrong password does not.
    const login = (await (await post('/v1/auth/login', { email: 'runner@example.com', password: 'long enough' })).json()) as any;
    expect(login.user.id).toBe(ab.user.id);
    expect((await post('/v1/auth/login', { email: 'runner@example.com', password: 'wrong password' })).status).toBe(401);
    expect((await post('/v1/auth/login', { email: 'nobody@example.com', password: 'long enough' })).status).toBe(401);
    // Only the hash is stored.
    const { rows } = await store.sql.query('SELECT password_hash FROM users WHERE id = $1', [ab.user.id]);
    expect(rows[0].password_hash).toMatch(/^scrypt\$16384\$/);
    expect(rows[0].password_hash).not.toContain('long enough');
  });

  it('locks an email for 15 minutes after 10 wrong passwords', async () => {
    await post('/v1/auth/signup', { email: 'locked@example.com', password: 'right password' });
    for (let i = 0; i < 10; i++) expect((await post('/v1/auth/login', { email: 'locked@example.com', password: `wrong ${i}` })).status).toBe(401);
    expect((await post('/v1/auth/login', { email: 'locked@example.com', password: 'right password' })).status).toBe(429);
    clock += 15 * 60_000 + 1;
    expect((await post('/v1/auth/login', { email: 'locked@example.com', password: 'right password' })).status).toBe(200);
  });

  it('changes the password (signing out other phones) and the email, with the current password', async () => {
    const phone1 = (await (await post('/v1/auth/signup', { email: 'change@example.com', password: 'old password' })).json()) as any;
    const phone2 = (await (await post('/v1/auth/login', { email: 'change@example.com', password: 'old password' })).json()) as any;
    expect((await post('/v1/account/password', { password: 'wrong one', newPassword: 'new password' }, phone1.token)).status).toBe(403);
    expect((await post('/v1/account/password', { password: 'old password', newPassword: 'short' }, phone1.token)).status).toBe(400);
    expect((await post('/v1/account/password', { password: 'old password', newPassword: 'new password' }, phone1.token)).status).toBe(204);
    expect((await get('/v1/me', phone1.token)).status).toBe(200);
    expect((await get('/v1/me', phone2.token)).status).toBe(401);
    expect((await post('/v1/auth/login', { email: 'change@example.com', password: 'old password' })).status).toBe(401);
    expect((await post('/v1/auth/login', { email: 'change@example.com', password: 'new password' })).status).toBe(200);

    await post('/v1/auth/signup', { email: 'taken@example.com', password: 'long enough' });
    expect((await post('/v1/account/email', { email: 'Taken@example.com', password: 'new password' }, phone1.token)).status).toBe(409);
    expect((await post('/v1/account/email', { email: 'moved@example.com', password: 'old password' }, phone1.token)).status).toBe(403);
    const moved = await post('/v1/account/email', { email: ' Moved@Example.com', password: 'new password' }, phone1.token);
    expect(((await moved.json()) as any).user.email).toBe('moved@example.com');
    expect((await post('/v1/auth/login', { email: 'moved@example.com', password: 'new password' })).status).toBe(200);
    expect((await post('/v1/auth/login', { email: 'change@example.com', password: 'new password' })).status).toBe(401);
  });

  it('turns a device account into the new account on sign-up, keeping its watch', async () => {
    const legacy = await store.createUser();
    await store.importSessionHash(legacy.id, createHash('sha256').update('device-signup').digest('hex'));
    await store.putCorosLink({ appUserId: legacy.id, accessToken: 'c', refreshToken: 'cr', accessTokenExpiresAt: clock + 3600_000, connectedAt: '2026-11-02T00:00:00.000Z' });
    const body = (await (await post('/v1/auth/signup', { email: 'device@example.com', password: 'long enough' }, 'device-signup')).json()) as any;
    expect(body.user.id).toBe(legacy.id);
    expect(((await (await get('/v1/watch/coros/status', body.token)).json()) as any).connected).toBe(true);
  });

  it('moves a device account\'s watch into the account it logs in to', async () => {
    const owner = (await (await post('/v1/auth/signup', { email: 'mover@example.com', password: 'long enough' })).json()) as any;
    const legacy = await store.createUser();
    await store.importSessionHash(legacy.id, createHash('sha256').update('device-login').digest('hex'));
    await store.putCorosLink({ appUserId: legacy.id, accessToken: 'c', refreshToken: 'cr', accessTokenExpiresAt: clock + 3600_000, connectedAt: '2026-11-02T00:00:00.000Z' });
    const body = (await (await post('/v1/auth/login', { email: 'mover@example.com', password: 'long enough' }, 'device-login')).json()) as any;
    expect(body.user.id).toBe(owner.user.id);
    expect(await store.getCorosLink(owner.user.id)).toBeDefined();
    expect(await store.getUser(legacy.id)).toBeUndefined();
  });

  it('saves the plan per account', async () => {
    const a = (await (await post('/v1/auth/signup', { email: 'state-a@example.com', password: 'long enough' })).json()) as any;
    const b = (await (await post('/v1/auth/signup', { email: 'state-b@example.com', password: 'long enough' })).json()) as any;
    expect(((await (await get('/v1/state', a.token)).json()) as any).data).toBeNull();
    const put = (token: string, data: unknown) =>
      fetch(base + '/v1/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ data }) });
    expect((await put(a.token, { planInput: { goal: 'half' }, done: { 'w-2026-12-10': true } })).status).toBe(200);
    expect((await put(a.token, [1, 2])).status).toBe(400);
    expect(((await (await get('/v1/state', a.token)).json()) as any).data).toEqual({ planInput: { goal: 'half' }, done: { 'w-2026-12-10': true } });
    expect(((await (await get('/v1/state', b.token)).json()) as any).data).toBeNull();
    expect((await fetch(base + '/v1/state')).status).toBe(401);
  });

  it('saves only when nobody else saved since (base), so two writers never overwrite each other unseen', async () => {
    const a = (await (await post('/v1/auth/signup', { email: 'base@example.com', password: 'long enough' })).json()) as any;
    const put = (body: unknown) =>
      fetch(base + '/v1/state', { method: 'PUT', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${a.token}` }, body: JSON.stringify(body) });
    const first = (await (await put({ data: { done: { x: true } }, base: null })).json()) as any;
    // A second phone that never loaded (base null) is told what is there now.
    const stale = await put({ data: { done: {} }, base: null });
    expect(stale.status).toBe(409);
    expect(((await stale.json()) as any).current).toEqual({ data: { done: { x: true } }, updatedAt: first.updatedAt });
    // Saves straight after each other still get distinct times.
    const second = (await (await put({ data: { done: { y: true } }, base: first.updatedAt })).json()) as any;
    const third = (await (await put({ data: { done: { z: true } }, base: second.updatedAt })).json()) as any;
    expect(new Set([first.updatedAt, second.updatedAt, third.updatedAt]).size).toBe(3);
    expect((await put({ data: { done: {} }, base: second.updatedAt })).status).toBe(409);
  });

  it('lets an athlete name a coach, who then sees and plans their program without accepting', async () => {
    const signup = async (email: string, extra: object = {}) =>
      (await (await post('/v1/auth/signup', { email, password: 'long enough', ...extra })).json()) as any;
    const req = (method: string, path: string, token: string, body?: unknown) =>
      fetch(base + path, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) });

    const coach = await signup('coach@example.com', { username: '@Coach.Kim' });
    expect(coach.user).toMatchObject({ username: 'coach.kim', coach: null });
    expect((await post('/v1/auth/signup', { email: 'other@example.com', password: 'long enough', username: 'COACH.kim' })).status).toBe(409);
    expect((await post('/v1/auth/signup', { email: 'bad@example.com', password: 'long enough', username: 'a b' })).status).toBe(400);

    const ann = await signup('ann@example.com');
    const bob = await signup('bob@example.com');
    expect(ann.user.username).toBeNull();
    // Not a coach: no athletes, and a username nobody has is refused.
    expect((await req('GET', '/v1/coach/clients', ann.token)).status).toBe(403);
    expect((await req('PUT', '/v1/account/coach', ann.token, { username: 'nobody' })).status).toBe(404);
    expect((await req('PUT', '/v1/account/coach', ann.token, { username: 'ann' })).status).toBe(404);

    const plan = { profile: { own: {} }, custom: [], adjustments: [], moves: {} };
    const annSaved = (await (await req('PUT', '/v1/state', ann.token, { data: { planInput: plan, done: { 'c-1': true } }, base: null })).json()) as any;
    expect(((await (await req('PUT', '/v1/account/coach', ann.token, { username: 'Coach.Kim' })).json()) as any).user.coach).toBe('coach.kim');
    expect(((await (await get('/v1/me', ann.token)).json()) as any).user.coach).toBe('coach.kim');

    const clients = ((await (await get('/v1/coach/clients', coach.token)).json()) as any).clients;
    expect(clients).toEqual([{ id: ann.user.id, email: 'ann@example.com', name: null }]);

    // The coach reads Ann's plan and activities, and nobody else's.
    const annState = (await (await get(`/v1/state?client=${ann.user.id}`, coach.token)).json()) as any;
    expect(annState).toEqual({ data: { planInput: plan, done: { 'c-1': true } }, updatedAt: annSaved.updatedAt });
    expect((await get(`/v1/activities?client=${ann.user.id}`, coach.token)).status).toBe(200);
    expect((await get(`/v1/state?client=${bob.user.id}`, coach.token)).status).toBe(404);
    expect((await get(`/v1/activities?client=${bob.user.id}`, coach.token)).status).toBe(404);
    expect((await get('/v1/state?client=not-a-uuid', coach.token)).status).toBe(404);
    expect((await get(`/v1/state?client=${coach.user.id}`, ann.token)).status).toBe(404);

    // The coach changes the plan only: Ann's ticked-off session stays.
    const built = { ...plan, custom: [{ id: 'c-2', date: '2026-12-14' }] };
    const coachSaved = await req('PUT', `/v1/state?client=${ann.user.id}`, coach.token, { data: { planInput: built, done: {} }, base: annSaved.updatedAt });
    expect(coachSaved.status).toBe(200);
    expect(((await (await get('/v1/state', ann.token)).json()) as any).data).toEqual({ planInput: built, done: { 'c-1': true } });
    expect((await req('PUT', `/v1/state?client=${ann.user.id}`, coach.token, { data: { done: {} } })).status).toBe(400);
    // Ann's phone saved before it saw the coach's change: told, not overwritten.
    expect((await req('PUT', '/v1/state', ann.token, { data: { planInput: plan, done: {} }, base: annSaved.updatedAt })).status).toBe(409);

    // Removing the coach ends their access.
    expect(((await (await req('DELETE', '/v1/account/coach', ann.token)).json()) as any).user.coach).toBeNull();
    expect((await get(`/v1/state?client=${ann.user.id}`, coach.token)).status).toBe(404);
    expect(((await (await get('/v1/coach/clients', coach.token)).json()) as any).clients).toEqual([]);
  });
});

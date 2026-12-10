import { randomBytes } from 'node:crypto';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import type { Config } from './config.js';
import { fromDetails, fromSummary, sportOf } from './garmin/activityMapper.js';
import type { GarminActivityDetails, GarminActivitySummary } from './garmin/activityMapper.js';
import { GarminApi, GarminApiError } from './garmin/api.js';
import { buildAuthorizeUrl, createPkce, exchangeCode, randomState } from './garmin/oauth.js';
import type { FetchFn } from './garmin/oauth.js';
import { toGarminWorkout } from './garmin/workoutMapper.js';
import { CorosNotConnected, CorosService } from './coros/service.js';
import { AppleAuth, AppleTokenError, nonceMatches } from './auth/apple.js';
import { checkPassword, hashPassword } from './auth/password.js';
import type { AppUser, Store } from './store.js';
import type { PlannedWorkout } from './types.js';

export interface Deps {
  cfg: Config;
  store: Store;
  fetchFn?: FetchFn;
  now?: () => number;
  log?: (msg: string) => void;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const NONCE_TTL_MS = 10 * 60_000;
const EXPO_GO = 'host.exp.Exponent';

type AuthedRequest = Request & { user?: AppUser; token?: string };

const bearer = (req: Request) => {
  const header = req.header('authorization') ?? '';
  return header.startsWith('Bearer ') ? header.slice(7) : '';
};

/** "Ada Lovelace" from Apple's fullName ({ givenName, familyName }) or a plain string. */
function fullName(v: unknown): string | undefined {
  if (typeof v === 'string') return v.trim().slice(0, 120) || undefined;
  if (v && typeof v === 'object') {
    const n = v as { givenName?: string | null; familyName?: string | null };
    return [n.givenName, n.familyName].filter(Boolean).join(' ').trim().slice(0, 120) || undefined;
  }
  return undefined;
}

/** Coach usernames: 3–30 of a–z, 0–9, _ . - (stored lower-case), starting with a letter or digit. */
const USERNAME = /^[a-z0-9][a-z0-9_.-]{2,29}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const cleanUsername = (v: unknown) =>
  String(v ?? '')
    .trim()
    .replace(/^@/, '')
    .toLowerCase();

export function createApp({ cfg, store, fetchFn = fetch, now = Date.now, log = console.log }: Deps) {
  /** What the app sees of an account: username is set for coaches, coach is an athlete's coach's username. */
  const publicUser = async (u: AppUser) => ({
    id: u.id,
    name: u.name ?? null,
    email: u.email ?? null,
    appleLinked: !!u.appleSub && !u.appleSub.startsWith('dev:'),
    username: u.username ?? null,
    coach: (u.coachId && (await store.getUser(u.coachId))?.username) || null,
  });

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '25mb' })); // activity details with samples can be large

  // CORS, only for web builds of the app (iPhone requests don't use it).
  app.use((req, res, next) => {
    const origin = req.header('origin');
    const local = !!origin && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    if (origin && (cfg.corsOrigins.includes(origin) || (cfg.devLogin && local))) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  const apiFor = async (appUserId: string) => {
    const link = await store.getLink(appUserId);
    return link ? new GarminApi(cfg, store, fetchFn, link, now) : undefined;
  };

  const coros = new CorosService(cfg, store, fetchFn, now);
  const apple = new AppleAuth(cfg, fetchFn, now);
  /** The client id the app's Apple tokens are issued for (its bundle id). */
  const appleClientId = cfg.apple.audiences.find((a) => a !== EXPO_GO) ?? cfg.apple.audiences[0];

  /** The app passes where to send the user after consent: its own link schemes, or a web build in CORS_ORIGINS. */
  const validRedirect = (req: Request, res: Response): string | undefined => {
    const appRedirectUri = String(req.body?.appRedirectUri ?? '');
    const scheme = appRedirectUri.split(':')[0];
    let origin = '';
    try {
      origin = new URL(appRedirectUri).origin;
    } catch {
      // not a URL
    }
    if (!appRedirectUri || !(cfg.allowedAppSchemes.includes(scheme) || cfg.corsOrigins.includes(origin))) {
      res.status(400).json({ error: `appRedirectUri must use one of: ${[...cfg.allowedAppSchemes, ...cfg.corsOrigins].join(', ')}` });
      return undefined;
    }
    return appRedirectUri;
  };

  app.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // ---------------------------------------------------------------------------
  // App API

  /** Signed in with a session token: an email account, or an older device or Sign in with Apple account. */
  const auth = async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const token = bearer(req);
    const user = token ? await store.findUserBySession(token) : undefined;
    if (!user) {
      res.status(401).json({ error: 'Unauthorized', code: 'signed_out' });
      return;
    }
    req.user = user;
    req.token = token;
    next();
  };

  // ---------------------------------------------------------------------------
  // Accounts

  // Email and password. Each person has their own account; the phone keeps its session token in
  // the keychain, so it stays signed in. A device account (older installs, which made one when a
  // watch was first connected) sends its token along: signing up turns it into the new account,
  // and logging in moves its watch connections over, so nobody has to connect their watch again.

  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const credentials = (req: Request, res: Response): { email: string; password: string } | undefined => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    if (!EMAIL.test(email) || email.length > 200) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return undefined;
    }
    if (password.length < 8 || password.length > 200) {
      res.status(400).json({ error: 'Use a password of at least 8 characters.' });
      return undefined;
    }
    return { email, password };
  };
  /** The device account (no Apple id, no password) the request is signed in as, if any. */
  const deviceAccount = async (req: Request) => {
    const token = bearer(req);
    const user = token ? await store.findUserBySession(token) : undefined;
    return user && !user.appleSub && !(await store.hasLogin(user.id)) ? user : undefined;
  };

  // ponytail: failed logins are counted per email in memory (lost on restart, per server); use the database with several servers.
  const failures = new Map<string, { count: number; until: number }>();
  const LOCK_AFTER = 10;
  const LOCK_MS = 15 * 60_000;
  const locked = (key: string) => {
    const f = failures.get(key);
    return !!f && f.count >= LOCK_AFTER && f.until > now();
  };
  const failed = (key: string) => {
    const f = failures.get(key);
    if (failures.size > 10_000) for (const [k, v] of failures) if (v.until <= now()) failures.delete(k);
    failures.set(key, { count: (f && f.until > now() ? f.count : 0) + 1, until: now() + LOCK_MS });
  };

  const USERNAME_TAKEN = 'This username is taken. Pick another one.';

  /** A username in the body makes a coach account. */
  app.post('/v1/auth/signup', async (req, res) => {
    const c = credentials(req, res);
    if (!c) return;
    const username = req.body?.username === undefined ? undefined : cleanUsername(req.body.username);
    if (username !== undefined && !USERNAME.test(username)) {
      res.status(400).json({ error: 'Use a username of 3 to 30 letters, digits, dots, dashes or underscores.' });
      return;
    }
    if (await store.findLogin(c.email)) {
      res.status(409).json({ error: 'There is already an account with this email. Log in instead.' });
      return;
    }
    if (username && (await store.findCoach(username))) {
      res.status(409).json({ error: USERNAME_TAKEN });
      return;
    }
    const user = (await deviceAccount(req)) ?? (await store.createUser());
    try {
      await store.setLogin(user.id, c.email, await hashPassword(c.password), username);
    } catch {
      // Two sign-ups with the same email or username at once: the unique indexes let one through.
      const taken = username && (await store.findCoach(username));
      res.status(409).json({ error: taken ? USERNAME_TAKEN : 'There is already an account with this email. Log in instead.' });
      return;
    }
    res.json({ token: await store.createSession(user.id), user: await publicUser((await store.getUser(user.id))!) });
  });

  app.post('/v1/auth/login', async (req, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    const password = String(req.body?.password ?? '');
    if (locked(email)) {
      res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
      return;
    }
    const login = email && password ? await store.findLogin(email) : undefined;
    if (!login || !(await checkPassword(password, login.passwordHash))) {
      failed(email);
      res.status(401).json({ error: 'Wrong email or password.' });
      return;
    }
    failures.delete(email);
    const device = await deviceAccount(req);
    if (device && device.id !== login.user.id) await store.mergeUser(device.id, login.user.id);
    res.json({ token: await store.createSession(login.user.id), user: await publicUser(login.user) });
  });

  // Sign in with Apple (older installs; the app no longer asks for it)

  /** A one-time nonce for the next Apple sign-in. The app passes it to Apple, which puts it in the token. */
  app.post('/v1/auth/apple/nonce', async (_req, res) => {
    const nonce = randomBytes(24).toString('base64url');
    const expiresAt = now() + NONCE_TTL_MS;
    await store.putNonce(nonce, expiresAt);
    res.json({ nonce, expiresAt });
  });

  /**
   * Signs in with an Apple identity token. If the request carries the session of a device
   * account from before Sign in with Apple, that account (and its watch connections) becomes
   * the Apple account, or is merged into it when the Apple account already exists.
   */
  app.post('/v1/auth/apple', async (req, res) => {
    const { identityToken, nonce, authorizationCode, email: bodyEmail } = req.body ?? {};
    if (typeof identityToken !== 'string' || typeof nonce !== 'string') {
      res.status(400).json({ error: 'Body must include identityToken and nonce' });
      return;
    }
    let id;
    try {
      id = await apple.verify(identityToken);
    } catch (e) {
      if (e instanceof AppleTokenError) {
        res.status(401).json({ error: e.message });
        return;
      }
      throw e;
    }
    if (!nonceMatches(id.nonce, nonce) || !(await store.takeNonce(nonce, now()))) {
      res.status(401).json({ error: 'This sign-in has expired. Try again.' });
      return;
    }
    const name = fullName(req.body?.fullName);
    const email = id.email ?? (typeof bodyEmail === 'string' ? bodyEmail : undefined);
    const token = bearer(req);
    const current = token ? await store.findUserBySession(token) : undefined;
    const legacy = current && !current.appleSub ? current : undefined;

    let user = await store.findUserByAppleSub(id.sub);
    if (user) {
      if (legacy) await store.mergeUser(legacy.id, user.id);
      await store.setApple(user.id, { sub: id.sub, email, name });
    } else if (legacy) {
      await store.setApple(legacy.id, { sub: id.sub, email, name });
      user = legacy;
    } else {
      user = await store.createUser({ appleSub: id.sub, email, name });
    }
    if (typeof authorizationCode === 'string' && apple.canRevoke(id.aud)) {
      try {
        const refresh = await apple.exchangeCode(authorizationCode, id.aud);
        if (refresh) await store.setAppleRefreshToken(user.id, refresh);
      } catch (e) {
        log(`Apple code exchange failed: ${(e as Error).message}`);
      }
    }
    const sessionToken = await store.createSession(user.id);
    res.json({ token: sessionToken, user: await publicUser((await store.getUser(user.id))!) });
  });

  /** Development only (DEV_LOGIN=1): sign in without Apple, e.g. from the web build. */
  app.post('/v1/auth/dev', async (req, res) => {
    if (!cfg.devLogin) {
      res.status(404).json({ error: 'Not found' });
      return;
    }
    const devId = String(req.body?.devId ?? 'developer').replace(/[^\w-]/g, '').slice(0, 40) || 'developer';
    const sub = `dev:${devId}`;
    const user = (await store.findUserByAppleSub(sub)) ?? (await store.createUser({ appleSub: sub, name: fullName(req.body?.name) ?? 'Developer' }));
    res.json({ token: await store.createSession(user.id), user: await publicUser(user) });
  });

  app.get('/v1/me', auth, async (req: AuthedRequest, res) => {
    res.json({ user: await publicUser(req.user!) });
  });

  // ---------------------------------------------------------------------------
  // Coaches. An athlete makes a coach account their coach by entering its username (the coach
  // doesn't have to accept). The coach then reads that athlete's plan and activities, and changes
  // the plan, through the same routes as the athlete, with ?client=<athlete id>.

  /** Whose plan a request is about: the signed-in user's, or with ?client= an athlete who named this user as coach. */
  const subjectOf = async (req: AuthedRequest, res: Response): Promise<string | undefined> => {
    const client = req.query.client;
    if (client === undefined) return req.user!.id;
    const athlete = typeof client === 'string' && UUID.test(client) ? await store.getUser(client) : undefined;
    if (!athlete || athlete.coachId !== req.user!.id) {
      res.status(404).json({ error: 'This athlete is not one of yours.' });
      return undefined;
    }
    return athlete.id;
  };

  app.put('/v1/account/coach', auth, async (req: AuthedRequest, res) => {
    const username = cleanUsername(req.body?.username);
    const coach = USERNAME.test(username) ? await store.findCoach(username) : undefined;
    if (!coach || coach.id === req.user!.id) {
      res.status(404).json({ error: 'There is no coach with this username.' });
      return;
    }
    await store.setCoach(req.user!.id, coach.id);
    res.json({ user: await publicUser((await store.getUser(req.user!.id))!) });
  });

  app.delete('/v1/account/coach', auth, async (req: AuthedRequest, res) => {
    await store.setCoach(req.user!.id, null);
    res.json({ user: await publicUser((await store.getUser(req.user!.id))!) });
  });

  app.get('/v1/coach/clients', auth, async (req: AuthedRequest, res) => {
    if (!req.user!.username) {
      res.status(403).json({ error: 'Only coach accounts have athletes.' });
      return;
    }
    const athletes = await store.listAthletes(req.user!.id);
    res.json({ clients: athletes.map((a) => ({ id: a.id, email: a.email ?? null, name: a.name ?? null })) });
  });

  /** The plan and progress the app saved for this account (data is null before the first save). */
  app.get('/v1/state', auth, async (req: AuthedRequest, res) => {
    const userId = await subjectOf(req, res);
    if (!userId) return;
    const state = await store.getState(userId);
    res.json({ data: state?.data ?? null, updatedAt: state?.updatedAt ?? null });
  });

  /**
   * Saves the plan and progress. With base (the updatedAt the app last loaded or saved, null for
   * none) only if nobody saved since: otherwise 409 with what is stored, so the app can put its
   * changes on top. A coach changes only the plan (planInput); progress and the watch stay the athlete's.
   */
  app.put('/v1/state', auth, async (req: AuthedRequest, res) => {
    const userId = await subjectOf(req, res);
    if (!userId) return;
    const data = req.body?.data;
    const base = req.body?.base;
    const coach = userId !== req.user!.id;
    if (!data || typeof data !== 'object' || Array.isArray(data) || (base !== undefined && base !== null && typeof base !== 'string')) {
      res.status(400).json({ error: 'Body must be { data: object, base?: string | null }' });
      return;
    }
    if (coach && (!data.planInput || typeof data.planInput !== 'object')) {
      res.status(400).json({ error: 'A coach saves the plan: { data: { planInput } }' });
      return;
    }
    const saved = await store.putState(userId, data, { base, planOnly: coach });
    if ('conflict' in saved) {
      res.status(409).json({ error: 'The plan was changed elsewhere.', current: saved.conflict });
      return;
    }
    res.json(saved);
  });

  app.post('/v1/auth/signout', auth, async (req: AuthedRequest, res) => {
    await store.deleteSession(req.token!);
    res.status(204).end();
  });

  // Account settings: both need the current password, and share the login's lockout.
  // A wrong password is 403, not 401: the app reads 401 as "signed out".
  const currentPasswordOk = async (req: AuthedRequest, res: Response) => {
    const user = req.user!;
    const hash = await store.getPasswordHash(user.id);
    if (!hash) {
      res.status(400).json({ error: 'This account has no password.' });
      return false;
    }
    const key = user.email?.toLowerCase() ?? user.id;
    if (locked(key)) {
      res.status(429).json({ error: 'Too many attempts. Try again in 15 minutes.' });
      return false;
    }
    if (!(await checkPassword(String(req.body?.password ?? ''), hash))) {
      failed(key);
      res.status(403).json({ error: 'Your current password is wrong.' });
      return false;
    }
    failures.delete(key);
    return true;
  };

  /** Changes the password. Every other phone signed in to the account is signed out. */
  app.post('/v1/account/password', auth, async (req: AuthedRequest, res) => {
    const next = String(req.body?.newPassword ?? '');
    if (next.length < 8 || next.length > 200) {
      res.status(400).json({ error: 'Use a new password of at least 8 characters.' });
      return;
    }
    if (!(await currentPasswordOk(req, res))) return;
    const user = req.user!;
    await store.setLogin(user.id, user.email!, await hashPassword(next));
    await store.deleteOtherSessions(user.id, req.token!);
    res.status(204).end();
  });

  /** Changes the email the account logs in with. */
  app.post('/v1/account/email', auth, async (req: AuthedRequest, res) => {
    const email = String(req.body?.email ?? '').trim().toLowerCase();
    if (!EMAIL.test(email) || email.length > 200) {
      res.status(400).json({ error: 'Enter a valid email address.' });
      return;
    }
    if (!(await currentPasswordOk(req, res))) return;
    const user = req.user!;
    const taken = await store.findLogin(email);
    if (taken && taken.user.id !== user.id) {
      res.status(409).json({ error: 'There is already an account with this email.' });
      return;
    }
    try {
      await store.setLogin(user.id, email, (await store.getPasswordHash(user.id))!);
    } catch {
      res.status(409).json({ error: 'There is already an account with this email.' });
      return;
    }
    res.json({ user: await publicUser((await store.getUser(user.id))!) });
  });

  /** Deletes the account: watch connections, pushed-workout ids, synced activities, sessions, and Sign in with Apple. */
  app.delete('/v1/account', auth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const api = await apiFor(userId);
    if (api) {
      try {
        await api.deregister();
      } catch (e) {
        log(`deregister failed: ${(e as Error).message}`);
      }
    }
    const refresh = await store.getAppleRefreshToken(userId);
    if (refresh && apple.canRevoke(appleClientId)) {
      try {
        await apple.revoke(refresh, appleClientId);
      } catch (e) {
        log(`Apple revoke failed: ${(e as Error).message}`);
      }
    }
    await store.deleteUser(userId);
    res.status(204).end();
  });

  app.get('/v1/watch/garmin/status', auth, async (req: AuthedRequest, res) => {
    const link = await store.getLink(req.user!.id);
    res.json({ connected: !!link, permissions: link?.permissions ?? [] });
  });

  app.post('/v1/watch/garmin/connect', auth, async (req: AuthedRequest, res) => {
    if (!cfg.garmin.clientId || !cfg.garmin.clientSecret) {
      res.status(503).json({ error: 'Garmin is not configured on the server (GARMIN_CLIENT_ID / GARMIN_CLIENT_SECRET).' });
      return;
    }
    const appRedirectUri = validRedirect(req, res);
    if (!appRedirectUri) return;
    const { codeVerifier, codeChallenge } = createPkce();
    const state = randomState();
    await store.putPending({ state, provider: 'garmin', appUserId: req.user!.id, codeVerifier, appRedirectUri, createdAt: now() });
    res.json({ authorizeUrl: buildAuthorizeUrl(cfg, state, codeChallenge) });
  });

  app.delete('/v1/watch/garmin', auth, async (req: AuthedRequest, res) => {
    const api = await apiFor(req.user!.id);
    if (api) {
      try {
        await api.deregister();
      } catch (e) {
        log(`deregister failed: ${(e as Error).message}`);
      }
    }
    await store.deleteLink(req.user!.id);
    await store.deleteWorkoutsForUser(req.user!.id);
    res.status(204).end();
  });

  /** Create or replace a workout on the user's Garmin Connect calendar. */
  app.put('/v1/watch/garmin/workouts/:localId', auth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const api = await apiFor(userId);
    if (!api) {
      res.status(409).json({ error: 'Garmin is not connected' });
      return;
    }
    const link = (await store.getLink(userId))!;
    if (link.permissions.length && !link.permissions.includes('WORKOUT_IMPORT')) {
      res.status(403).json({ error: 'Workout sharing is switched off for this app in Garmin Connect.' });
      return;
    }
    const workout = req.body?.workout as PlannedWorkout | undefined;
    if (!workout || !ISO_DATE.test(workout.date) || !Array.isArray(workout.blocks)) {
      res.status(400).json({ error: 'Body must be { workout: PlannedWorkout }' });
      return;
    }
    const localId = String(req.params.localId);
    const garminWorkout = toGarminWorkout(workout, cfg.garmin.providerName);

    // Replace = remove the old calendar entry and workout, then create fresh.
    const existing = await store.getWorkout(userId, localId);
    if (existing) {
      await api.deleteSchedule(existing.scheduleId);
      await api.deleteWorkout(existing.garminWorkoutId);
      await store.deleteWorkout(userId, localId);
    }
    const garminWorkoutId = await api.createWorkout(garminWorkout);
    const scheduleId = await api.scheduleWorkout(garminWorkoutId, workout.date);
    await store.putWorkout({
      appUserId: userId,
      localId,
      date: workout.date,
      garminWorkoutId,
      scheduleId,
      updatedAt: new Date(now()).toISOString(),
    });
    res.json({ externalId: garminWorkoutId, scheduleId });
  });

  app.delete('/v1/watch/garmin/workouts/:localId', auth, async (req: AuthedRequest, res) => {
    const userId = req.user!.id;
    const localId = String(req.params.localId);
    const existing = await store.getWorkout(userId, localId);
    const api = await apiFor(userId);
    if (existing && api) {
      await api.deleteSchedule(existing.scheduleId);
      await api.deleteWorkout(existing.garminWorkoutId);
    }
    await store.deleteWorkout(userId, localId);
    res.status(204).end();
  });

  app.get('/v1/activities', auth, async (req: AuthedRequest, res) => {
    const userId = await subjectOf(req, res);
    if (!userId) return;
    const since = String(req.query.since ?? '0000-01-01');
    if (!ISO_DATE.test(since) && since !== '0000-01-01') {
      res.status(400).json({ error: 'since must be YYYY-MM-DD' });
      return;
    }
    const link = await store.getLink(userId);
    const activities = link ? await store.listActivities(link.garminUserId, since) : [];
    // Minutes east of UTC, from the phone: COROS gives start times in UTC only.
    const tz = Math.max(-840, Math.min(840, Number(req.query.tz) || 0));
    if (await store.getCorosLink(userId)) activities.push(...(await coros.activities(userId, since, tz)));
    res.json({ activities: activities.sort((a, b) => a.startTime.localeCompare(b.startTime)) });
  });

  // ---------------------------------------------------------------------------
  // COROS (official MCP endpoint, self-service OAuth)

  app.get('/v1/watch/coros/status', auth, async (req: AuthedRequest, res) => {
    res.json(await coros.status(req.user!.id));
  });

  app.post('/v1/watch/coros/connect', auth, async (req: AuthedRequest, res) => {
    const appRedirectUri = validRedirect(req, res);
    if (!appRedirectUri) return;
    res.json({ authorizeUrl: await coros.startAuth(req.user!.id, appRedirectUri) });
  });

  app.delete('/v1/watch/coros', auth, async (req: AuthedRequest, res) => {
    await coros.disconnect(req.user!.id);
    res.status(204).end();
  });

  app.put('/v1/watch/coros/workouts/:localId', auth, async (req: AuthedRequest, res) => {
    const workout = req.body?.workout as PlannedWorkout | undefined;
    if (!workout || !ISO_DATE.test(workout.date) || !Array.isArray(workout.blocks)) {
      res.status(400).json({ error: 'Body must be { workout: PlannedWorkout }' });
      return;
    }
    res.json(await coros.upsertWorkout(req.user!.id, String(req.params.localId), workout));
  });

  app.delete('/v1/watch/coros/workouts/:localId', auth, async (req: AuthedRequest, res) => {
    res.json(await coros.deleteWorkout(req.user!.id, String(req.params.localId)));
  });

  app.get('/coros/oauth/callback', async (req, res) => {
    const state = String(req.query.state ?? '');
    const pending = state ? await store.takePending(state) : undefined;
    if (!pending || pending.provider !== 'coros') {
      res.status(400).send('This COROS sign-in link has expired. Go back to the app and try again.');
      return;
    }
    const back = (params: Record<string, string>) => {
      const sep = pending.appRedirectUri.includes('?') ? '&' : '?';
      res.redirect(302, pending.appRedirectUri + sep + new URLSearchParams(params).toString());
    };
    if (req.query.error || !req.query.code) {
      back({ status: 'error', message: String(req.query.error ?? 'Access was not granted') });
      return;
    }
    try {
      await coros.finishAuth(pending, String(req.query.code));
      back({ status: 'connected' });
    } catch (e) {
      log(`COROS OAuth callback failed: ${(e as Error).message}`);
      back({ status: 'error', message: 'Could not finish connecting to COROS' });
    }
  });

  // ---------------------------------------------------------------------------
  // Garmin OAuth redirect

  app.get('/garmin/oauth/callback', async (req, res) => {
    const state = String(req.query.state ?? '');
    const pending = state ? await store.takePending(state) : undefined;
    if (!pending || (pending.provider && pending.provider !== 'garmin')) {
      res.status(400).send('This Garmin sign-in link has expired. Go back to the app and try again.');
      return;
    }
    const back = (params: Record<string, string>) => {
      const sep = pending.appRedirectUri.includes('?') ? '&' : '?';
      res.redirect(302, pending.appRedirectUri + sep + new URLSearchParams(params).toString());
    };
    if (req.query.error || !req.query.code) {
      back({ status: 'error', message: String(req.query.error ?? 'Access was not granted') });
      return;
    }
    try {
      const tokens = await exchangeCode(cfg, fetchFn, String(req.query.code), pending.codeVerifier, now());
      const provisional = {
        appUserId: pending.appUserId,
        garminUserId: '',
        ...tokens,
        permissions: [] as string[],
        connectedAt: new Date(now()).toISOString(),
      };
      const api = new GarminApi(cfg, store, fetchFn, provisional, now);
      const garminUserId = await api.userId();
      const permissions = await api.permissions().catch((): string[] => []);
      const link = { ...provisional, garminUserId, permissions };
      await store.putLink(link);
      // After the link is stored, so the webhooks find the user when the old activities arrive.
      // Only with Garmin's historical-data access (not part of the Starter tier): without it every request is a 412.
      if (permissions.includes('HISTORICAL_DATA_EXPORT')) {
        await new GarminApi(cfg, store, fetchFn, link, now).backfill().catch((e) => log(`Garmin backfill failed: ${(e as Error).message}`));
      }
      back({ status: 'connected' });
    } catch (e) {
      log(`Garmin OAuth callback failed: ${(e as Error).message}`);
      back({ status: 'error', message: 'Could not finish connecting to Garmin' });
    }
  });

  // ---------------------------------------------------------------------------
  // Garmin push webhooks (configure these URLs in the Garmin developer portal)

  // Garmin's endpoint tool drops query strings when it saves a URL, so the token can also be a path segment:
  // /garmin/webhooks/<token>/activities. ?token=… still works.
  const hook = (name: string) => [`/garmin/webhooks/${name}`, `/garmin/webhooks/:token/${name}`];
  const webhookGuard = (req: Request, res: Response, next: NextFunction) => {
    if (cfg.garmin.webhookToken && (req.params.token ?? req.query.token) !== cfg.garmin.webhookToken) {
      res.status(403).end();
      return;
    }
    next();
  };

  // Always answer 200 quickly so Garmin does not retry; bad records are logged.
  const handle = (fn: (body: any) => Promise<void>) => async (req: Request, res: Response) => {
    log(`Garmin webhook ${req.path}: ${JSON.stringify(req.body ?? {}).slice(0, 300)}`);
    try {
      await fn(req.body ?? {});
    } catch (e) {
      log(`webhook processing error: ${(e as Error).message}`);
    }
    res.status(200).end();
  };

  app.post(
    hook('activities'),
    webhookGuard,
    handle(async (body: { activities?: GarminActivitySummary[] }) => {
      for (const a of body.activities ?? []) {
        if (!sportOf(a.activityType) || !(await store.findLinkByGarminUser(String(a.userId)))) continue;
        await store.upsertActivity(String(a.userId), fromSummary(a));
      }
    }),
  );

  app.post(
    hook('activity-details'),
    webhookGuard,
    handle(async (body: { activityDetails?: GarminActivityDetails[] }) => {
      for (const d of body.activityDetails ?? []) {
        if (!sportOf(d.summary?.activityType) || !(await store.findLinkByGarminUser(String(d.userId)))) continue;
        await store.upsertActivity(String(d.userId), fromDetails(d));
      }
    }),
  );

  app.post(
    hook('deregistrations'),
    webhookGuard,
    handle(async (body: { deregistrations?: { userId: string }[] }) => {
      for (const d of body.deregistrations ?? []) {
        const link = await store.findLinkByGarminUser(String(d.userId));
        if (link) {
          await store.deleteLink(link.appUserId);
          await store.deleteWorkoutsForUser(link.appUserId);
        }
      }
    }),
  );

  app.post(
    hook('permissions'),
    webhookGuard,
    handle(async (body: { userPermissionsChange?: { userId: string; permissions: string[] }[] }) => {
      for (const p of body.userPermissionsChange ?? []) {
        const link = await store.findLinkByGarminUser(String(p.userId));
        if (link) await store.putLink({ ...link, permissions: p.permissions ?? [] });
      }
    }),
  );

  // ---------------------------------------------------------------------------

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    const status =
      err instanceof GarminApiError
        ? err.status >= 500
          ? 502
          : err.status
        : err instanceof CorosNotConnected
          ? 409
          : 500;
    log(`error: ${(err as Error)?.message ?? err}`);
    res.status(status).json({ error: (err as Error)?.message ?? 'Internal error' });
  });

  return app;
}

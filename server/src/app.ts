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

const publicUser = (u: AppUser) => ({ id: u.id, name: u.name ?? null, email: u.email ?? null, appleLinked: !!u.appleSub && !u.appleSub.startsWith('dev:') });

export function createApp({ cfg, store, fetchFn = fetch, now = Date.now, log = console.log }: Deps) {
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

  /** Signed in with a session token: a device account, or an older Sign in with Apple account. */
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

  /** An anonymous account for this phone or browser: its session token is the only key. */
  // ponytail: no rate limit, so anyone can create empty accounts; add one per IP if that gets abused.
  app.post('/v1/auth/device', async (_req, res) => {
    const user = await store.createUser();
    res.json({ token: await store.createSession(user.id), user: publicUser(user) });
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
    res.json({ token: sessionToken, user: publicUser((await store.getUser(user.id))!) });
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
    res.json({ token: await store.createSession(user.id), user: publicUser(user) });
  });

  app.get('/v1/me', auth, (req: AuthedRequest, res) => {
    res.json({ user: publicUser(req.user!) });
  });

  app.post('/v1/auth/signout', auth, async (req: AuthedRequest, res) => {
    await store.deleteSession(req.token!);
    res.status(204).end();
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
    const userId = req.user!.id;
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
      const permissions = await api.permissions().catch(() => []);
      await store.putLink({ ...provisional, garminUserId, permissions });
      back({ status: 'connected' });
    } catch (e) {
      log(`Garmin OAuth callback failed: ${(e as Error).message}`);
      back({ status: 'error', message: 'Could not finish connecting to Garmin' });
    }
  });

  // ---------------------------------------------------------------------------
  // Garmin push webhooks (configure these URLs in the Garmin developer portal)

  const webhookGuard = (req: Request, res: Response, next: NextFunction) => {
    if (cfg.garmin.webhookToken && req.query.token !== cfg.garmin.webhookToken) {
      res.status(403).end();
      return;
    }
    next();
  };

  // Always answer 200 quickly so Garmin does not retry; bad records are logged.
  const handle = (fn: (body: any) => Promise<void>) => async (req: Request, res: Response) => {
    try {
      await fn(req.body ?? {});
    } catch (e) {
      log(`webhook processing error: ${(e as Error).message}`);
    }
    res.status(200).end();
  };

  app.post(
    '/garmin/webhooks/activities',
    webhookGuard,
    handle(async (body: { activities?: GarminActivitySummary[] }) => {
      for (const a of body.activities ?? []) {
        if (!sportOf(a.activityType) || !(await store.findLinkByGarminUser(String(a.userId)))) continue;
        await store.upsertActivity(String(a.userId), fromSummary(a));
      }
    }),
  );

  app.post(
    '/garmin/webhooks/activity-details',
    webhookGuard,
    handle(async (body: { activityDetails?: GarminActivityDetails[] }) => {
      for (const d of body.activityDetails ?? []) {
        if (!sportOf(d.summary?.activityType) || !(await store.findLinkByGarminUser(String(d.userId)))) continue;
        await store.upsertActivity(String(d.userId), fromDetails(d));
      }
    }),
  );

  app.post(
    '/garmin/webhooks/deregistrations',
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
    '/garmin/webhooks/permissions',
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

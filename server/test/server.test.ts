import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { deviceLabel, lapsFromDetails, routeFromSamples, seriesFromSamples, fromSummary } from '../src/garmin/activityMapper.js';
import { speedFromPace, toGarminWorkout } from '../src/garmin/workoutMapper.js';
import type { GarminRepeatStep, GarminStep } from '../src/garmin/workoutMapper.js';
import type { Store } from '../src/store.js';
import { openTestStore } from './db.js';
import type { PlannedWorkout } from '../src/types.js';

const intervals: PlannedWorkout = {
  id: 'w-2026-12-10',
  date: '2026-12-10',
  type: 'intervals',
  title: 'Intervals',
  subtitle: '6 × 800 m',
  distanceKm: 9.1,
  durationMin: 47,
  blocks: [
    { kind: 'step', role: 'warmup', zone: 'easy', label: 'Warm up', duration: { kind: 'distance', meters: 2000 }, pace: { fast: 330, slow: 368 } },
    {
      kind: 'repeat',
      count: 6,
      steps: [
        { kind: 'step', role: 'work', zone: 'interval', label: 'Interval', duration: { kind: 'distance', meters: 800 }, pace: { fast: 251, slow: 259 } },
        { kind: 'step', role: 'recover', zone: 'walk', label: 'Walking rest', duration: { kind: 'time', seconds: 120 } },
      ],
    },
    { kind: 'step', role: 'cooldown', zone: 'easy', label: 'Cool down', duration: { kind: 'distance', meters: 1500 }, pace: { fast: 330, slow: 368 } },
  ],
};

describe('Training API workout mapping', () => {
  it('sends heart-rate ranges in bpm instead of the pace when the runner chose heart rate', () => {
    const easy = { kind: 'step' as const, role: 'run' as const, zone: 'easy', label: 'Easy', duration: { kind: 'distance' as const, meters: 8000 }, pace: { target: 330, fast: 325, slow: 335 }, hr: { low: 124, high: 148 } };
    const out = toGarminWorkout({ ...intervals, blocks: [easy] }, 'Train2Race');
    expect(out.segments[0].steps[0]).toMatchObject({ targetType: 'HEART_RATE', targetValueLow: 124, targetValueHigh: 148 });
  });

  it('maps rides with power targets, pool swims, and bricks as multi-sport', () => {
    const ride = { kind: 'step' as const, sport: 'bike' as const, role: 'work' as const, zone: 'pRace', label: 'Race power', duration: { kind: 'distance' as const, meters: 15000 }, power: { target: 185, low: 180, high: 190 } };
    const run = { kind: 'step' as const, sport: 'run' as const, role: 'work' as const, zone: 'marathon', label: 'Run off the bike', duration: { kind: 'distance' as const, meters: 5000 }, pace: { target: 315, fast: 310, slow: 320 } };
    const brick = toGarminWorkout({ ...intervals, title: '60 km ride + 5 km run', blocks: [ride, run] }, 'Train2Race');
    expect(brick.sport).toBe('MULTI_SPORT');
    expect(brick.segments.map((x) => x.sport)).toEqual(['CYCLING', 'RUNNING']);
    expect(brick.segments[0].steps[0]).toMatchObject({ targetType: 'POWER', targetValueLow: 180, targetValueHigh: 190 });
    const swim = toGarminWorkout(
      {
        ...intervals,
        blocks: [
          { kind: 'repeat', count: 6, steps: [
            { kind: 'step', sport: 'swim', role: 'work', zone: 'sCss', label: 'CSS', duration: { kind: 'distance', meters: 200 }, swim: { target: 105, fast: 102, slow: 108 } },
            { kind: 'step', sport: 'swim', role: 'recover', zone: 'rest', label: 'Rest', duration: { kind: 'time', seconds: 20 } },
          ] },
        ],
      },
      'Train2Race',
    );
    expect(swim.sport).toBe('LAP_SWIMMING');
    expect(swim.segments[0]).toMatchObject({ poolLength: 25, poolLengthUnit: 'METER' });
    const rep = swim.segments[0].steps[0] as GarminRepeatStep;
    expect(rep.steps[0]).toMatchObject({ durationType: 'DISTANCE', durationValue: 200, description: 'CSS @ 1:45/100m' });
    expect(rep.steps[1]).toMatchObject({ intensity: 'REST', durationType: 'TIME', durationValue: 20 });
  });

  const g = toGarminWorkout(intervals, 'Train2Race');
  const steps = g.segments[0].steps;

  it('builds one running segment with warm-up, repeat and cool-down', () => {
    expect(g.sport).toBe('RUNNING');
    expect(steps.map((s) => s.type)).toEqual(['WorkoutStep', 'WorkoutRepeatStep', 'WorkoutStep']);
    const rep = steps[1] as GarminRepeatStep;
    expect(rep.repeatValue).toBe(6);
    expect(rep.repeatType).toBe('REPEAT_UNTIL_STEPS_CMPLT');
  });

  it('numbers steps depth-first', () => {
    const rep = steps[1] as GarminRepeatStep;
    expect([steps[0].stepOrder, rep.stepOrder, rep.steps[0].stepOrder, rep.steps[1].stepOrder, steps[2].stepOrder]).toEqual([1, 2, 3, 4, 5]);
  });

  it('maps durations, intensities and pace targets (m/s, low = slower)', () => {
    const wu = steps[0] as GarminStep;
    expect(wu).toMatchObject({ intensity: 'WARMUP', durationType: 'DISTANCE', durationValue: 2000, durationValueType: 'METER', targetType: 'PACE' });
    const work = (steps[1] as GarminRepeatStep).steps[0];
    expect(work.intensity).toBe('INTERVAL');
    expect(work.targetValueLow).toBe(speedFromPace(259));
    expect(work.targetValueHigh).toBe(speedFromPace(251));
    expect(work.targetValueLow!).toBeLessThan(work.targetValueHigh!);
    const rec = (steps[1] as GarminRepeatStep).steps[1];
    expect(rec).toMatchObject({ intensity: 'REST', durationType: 'TIME', durationValue: 120, targetType: 'OPEN', targetValueLow: null });
  });
});

describe('laps from activity details', () => {
  it('splits cumulative samples at lap boundaries', () => {
    const samples = Array.from({ length: 601 }, (_, i) => ({
      startTimeInSeconds: 1000 + i,
      totalDistanceInMeters: i < 300 ? i * 3 : 900 + (i - 300) * 4,
      timerDurationInSeconds: i,
      heartRate: i < 300 ? 140 : 165,
    }));
    const laps = lapsFromDetails({
      userId: 'u',
      summary: { startTimeInSeconds: 1000, durationInSeconds: 600, activityType: 'RUNNING' },
      samples,
      laps: [{ startTimeInSeconds: 1000 }, { startTimeInSeconds: 1300 }],
    })!;
    expect(laps).toHaveLength(2);
    expect(laps[0]).toEqual({ distanceM: 900, durationS: 300, avgHr: 140 });
    expect(laps[1]).toEqual({ distanceM: 1200, durationS: 300, avgHr: 165 });
  });

  it('keeps a ride\'s power: per lap and, averaged, in the series', () => {
    const samples = Array.from({ length: 1200 }, (_, i) => ({
      startTimeInSeconds: 1000 + i,
      totalDistanceInMeters: i * 9,
      timerDurationInSeconds: i,
      powerInWatts: i < 600 ? 150 + (i % 2) * 20 : 250,
    }));
    const laps = lapsFromDetails({
      userId: 'u',
      summary: { startTimeInSeconds: 1000, durationInSeconds: 1200, activityType: 'CYCLING' },
      samples,
      laps: [{ startTimeInSeconds: 1000 }, { startTimeInSeconds: 1600 }],
    })!;
    expect(laps.map((l) => l.avgPower)).toEqual([160, 250]);
    const series = seriesFromSamples(samples)!;
    expect(series[1][4]).toBe(160); // the 4 seconds up to the second point: 150, 170, 150, 170
    expect(series.at(-1)![4]).toBe(250);
  });

  it('keeps a thinned GPS track and a readable device name', () => {
    // 600 samples, the first 10 indoors (no GPS); out of order to check the sort.
    const samples = Array.from({ length: 600 }, (_, i) => ({
      startTimeInSeconds: 1000 + i,
      ...(i >= 10 && { latitudeInDegree: 57.0481234567 + i * 1e-5, longitudeInDegree: 9.9187 }),
    })).reverse();
    const route = routeFromSamples(samples)!;
    expect(route.length).toBeLessThanOrEqual(151);
    expect(route[0]).toEqual([57.04822, 9.9187]); // first GPS point, rounded to 5 decimals
    expect(route[route.length - 1]).toEqual([57.05411, 9.9187]); // last point always kept
    expect(routeFromSamples([{ startTimeInSeconds: 1 }, { startTimeInSeconds: 2 }])).toBeUndefined(); // treadmill
    expect(deviceLabel('forerunner965')).toBe('Forerunner 965');
    expect(deviceLabel('Forerunner 965')).toBe('Forerunner 965');
    expect(deviceLabel('unknown')).toBeUndefined();
  });

  it('keeps a thinned series for the charts, and the summary stats', () => {
    const samples = Array.from({ length: 1200 }, (_, i) => ({
      startTimeInSeconds: 1000 + i,
      timerDurationInSeconds: i,
      totalDistanceInMeters: i * 3.3333,
      heartRate: 140 + (i % 20),
      ...(i % 2 === 0 && { elevationInMeters: 10.04 + i / 100 }),
    }));
    const series = seriesFromSamples(samples)!;
    expect(series.length).toBeLessThanOrEqual(301);
    expect(series[0]).toEqual([0, 0, 140, 10]);
    expect(series.at(-1)).toEqual([3997, 1199, 159, null]); // the last sample is always kept
    expect(seriesFromSamples([{ startTimeInSeconds: 1 }])).toBeUndefined();
    const a = fromSummary({
      userId: 'u',
      startTimeInSeconds: 0,
      durationInSeconds: 2381,
      activeKilocalories: 631.4,
      totalElevationGainInMeters: 33.2,
      averageRunCadenceInStepsPerMinute: 171.3,
      maxSpeedInMetersPerSecond: 5.43,
    });
    expect(a).toMatchObject({ calories: 631, elevationGainM: 33, cadence: 171, maxSpeed: 5.43 });
  });
});

// ---------------------------------------------------------------------------
// End-to-end against a fake Garmin

const calls: { method: string; url: string; body?: string }[] = [];
let clock = Date.parse('2026-12-08T09:00:00Z');
let nextWorkoutId = 1000;
let lastChallenge = '';
let accessToken = 'access-1';

const fakeGarmin: typeof fetch = async (input, init) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  const body = typeof init?.body === 'string' ? init.body : undefined;
  calls.push({ method, url, body });
  const json = (status: number, data: unknown) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  if (url.endsWith('/di-oauth2-service/oauth/token')) {
    const p = new URLSearchParams(body);
    if (p.get('client_secret') !== 'secret') return json(401, { error: 'bad client' });
    if (p.get('grant_type') === 'authorization_code') {
      const challenge = createHash('sha256').update(p.get('code_verifier')!).digest('base64url');
      if (challenge !== lastChallenge || p.get('code') !== 'the-code') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: accessToken, refresh_token: 'refresh-1', expires_in: 86400, refresh_token_expires_in: 7775998 });
    }
    if (p.get('grant_type') === 'refresh_token') {
      accessToken = 'access-2';
      return json(200, { access_token: accessToken, refresh_token: 'refresh-2', expires_in: 86400, refresh_token_expires_in: 7775998 });
    }
  }
  const authOk = (init?.headers as Record<string, string>)?.Authorization === `Bearer ${accessToken}`;
  if (!authOk) return json(401, { error: 'expired' });
  if (url.endsWith('/wellness-api/rest/user/id')) return json(200, { userId: 'garmin-user-1' });
  if (url.endsWith('/wellness-api/rest/user/permissions')) return json(200, ['ACTIVITY_EXPORT', 'WORKOUT_IMPORT']);
  if (url.endsWith('/wellness-api/rest/user/registration') && method === 'DELETE') return new Response(null, { status: 204 });
  if (url.includes('/wellness-api/rest/backfill/')) return new Response(null, { status: 202 });
  if (url.endsWith('/workoutportal/workout/v2') && method === 'POST') return json(200, { workoutId: nextWorkoutId++ });
  if (url.endsWith('/training-api/schedule') && method === 'POST') return json(200, 5000 + nextWorkoutId);
  if (method === 'DELETE') return new Response(null, { status: 204 });
  return json(404, { error: 'not found' });
};

describe('server with a fake Garmin', () => {
  let server: Server;
  let base = '';
  let token = '';
  let store: Store;
  const cfg = loadConfig({
    DEV_LOGIN: '1',
    GARMIN_CLIENT_ID: 'client',
    GARMIN_CLIENT_SECRET: 'secret',
    PUBLIC_BASE_URL: 'https://train2race.example.com',
    GARMIN_WEBHOOK_TOKEN: 'hook',
    CORS_ORIGINS: 'https://app.example.com',
  } as NodeJS.ProcessEnv);

  const api = (path: string, init: RequestInit = {}) =>
    fetch(base + path, {
      redirect: 'manual',
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, ...(init.headers ?? {}) },
    });

  beforeAll(async () => {
    store = await openTestStore();
    const app = createApp({ cfg, store, fetchFn: fakeGarmin, now: () => clock, log: () => undefined });
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const res = await fetch(base + '/v1/auth/dev', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ devId: 'garmin-test' }) });
    token = ((await res.json()) as { token: string }).token;
  });
  afterAll(async () => {
    server.close();
    await store.close();
  });

  it('rejects requests without a valid token', async () => {
    const res = await fetch(base + '/v1/watch/garmin/status', { headers: { Authorization: 'Bearer nope' } });
    expect(res.status).toBe(401);
  });

  it('only redirects back to the app scheme or the hosted web build', async () => {
    const connect = (appRedirectUri: string) => api('/v1/watch/garmin/connect', { method: 'POST', body: JSON.stringify({ appRedirectUri }) });
    expect((await connect('https://evil.example')).status).toBe(400);
    expect((await connect('https://app.example.com.evil.example/')).status).toBe(400);
    expect((await connect('https://app.example.com/')).status).toBe(200);
  });

  it('connects through OAuth2 PKCE', async () => {
    const res = await api('/v1/watch/garmin/connect', {
      method: 'POST',
      body: JSON.stringify({ appRedirectUri: 'runplan://garmin-connected' }),
    });
    const { authorizeUrl } = (await res.json()) as { authorizeUrl: string };
    const u = new URL(authorizeUrl);
    expect(u.origin + u.pathname).toBe('https://connect.garmin.com/oauth2Confirm');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    expect(u.searchParams.get('redirect_uri')).toBe('https://train2race.example.com/garmin/oauth/callback');
    lastChallenge = u.searchParams.get('code_challenge')!;

    calls.length = 0;
    const cb = await fetch(`${base}/garmin/oauth/callback?code=the-code&state=${u.searchParams.get('state')}`, { redirect: 'manual' });
    expect(cb.status).toBe(302);
    expect(cb.headers.get('location')).toBe('runplan://garmin-connected?status=connected');
    // Runs recorded before connecting are asked for: Garmin pushes the last 30 days to the webhooks.
    const end = clock / 1000;
    const window = `summaryStartTimeInSeconds=${end - 30 * 86400}&summaryEndTimeInSeconds=${end}`;
    expect(calls.filter((c) => c.url.includes('/backfill/')).map((c) => `${c.method} ${c.url.split('/rest')[1]}`)).toEqual([
      `GET /backfill/activities?${window}`,
      `GET /backfill/activityDetails?${window}`,
    ]);

    const status = (await (await api('/v1/watch/garmin/status')).json()) as { connected: boolean; permissions: string[] };
    expect(status).toEqual({ connected: true, permissions: ['ACTIVITY_EXPORT', 'WORKOUT_IMPORT'] });
  });

  it('refuses a reused OAuth state', async () => {
    const res = await fetch(`${base}/garmin/oauth/callback?code=the-code&state=unknown`, { redirect: 'manual' });
    expect(res.status).toBe(400);
  });

  it('pushes a workout and schedules it on its date', async () => {
    calls.length = 0;
    const res = await api(`/v1/watch/garmin/workouts/${intervals.id}`, { method: 'PUT', body: JSON.stringify({ workout: intervals }) });
    expect(res.status).toBe(200);
    const out = (await res.json()) as { externalId: string; scheduleId: string };
    expect(out.externalId).toBe('1000');
    const create = calls.find((c) => c.url.endsWith('/workoutportal/workout/v2'))!;
    expect(JSON.parse(create.body!).segments[0].steps).toHaveLength(3);
    const sched = calls.find((c) => c.url.endsWith('/training-api/schedule'))!;
    expect(JSON.parse(sched.body!)).toEqual({ workoutId: 1000, date: '2026-12-10' });
  });

  it('replaces the Garmin workout when the session changes', async () => {
    calls.length = 0;
    const changed = { ...intervals, subtitle: '5 × 800 m' };
    const res = await api(`/v1/watch/garmin/workouts/${intervals.id}`, { method: 'PUT', body: JSON.stringify({ workout: changed }) });
    expect(res.status).toBe(200);
    expect(calls.map((c) => `${c.method} ${new URL(c.url).pathname}`)).toEqual([
      expect.stringMatching(/^DELETE \/training-api\/schedule\//),
      'DELETE /training-api/workout/v2/1000',
      'POST /workoutportal/workout/v2',
      'POST /training-api/schedule',
    ]);
  });

  it('refreshes the access token when it is about to expire', async () => {
    clock += 2 * 86400 * 1000;
    calls.length = 0;
    const res = await api(`/v1/watch/garmin/workouts/${intervals.id}`, { method: 'DELETE' });
    expect(res.status).toBe(204);
    expect(calls[0].url).toContain('/oauth/token');
    expect(new URLSearchParams(calls[0].body).get('grant_type')).toBe('refresh_token');
  });

  it('stores runs pushed by Garmin and returns them with laps', async () => {
    const start = Date.parse('2026-12-10T06:30:00Z') / 1000;
    const summary = {
      userId: 'garmin-user-1',
      activityId: 77,
      activityName: 'Copenhagen Running',
      activityType: 'RUNNING',
      startTimeInSeconds: start,
      startTimeOffsetInSeconds: 3600,
      durationInSeconds: 2820,
      distanceInMeters: 9050,
      averageHeartRateInBeatsPerMinute: 151,
    };
    expect((await fetch(base + '/garmin/webhooks/activities', { method: 'POST' })).status).toBe(403); // token required
    const post = (path: string, body: unknown) =>
      fetch(`${base}${path}?token=hook`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    expect(
      (await post('/garmin/webhooks/activities', {
        activities: [summary, { ...summary, activityId: 78, activityType: 'CYCLING' }, { ...summary, activityId: 79, activityType: 'YOGA' }],
      })).status,
    ).toBe(200);
    const samples = Array.from({ length: 11 }, (_, i) => ({ startTimeInSeconds: start + i * 60, totalDistanceInMeters: i * 200, timerDurationInSeconds: i * 60 }));
    await post('/garmin/webhooks/activity-details', {
      activityDetails: [{ userId: 'garmin-user-1', activityId: 77, summary, samples, laps: [{ startTimeInSeconds: start }, { startTimeInSeconds: start + 300 }] }],
    });

    const body = (await (await api('/v1/activities?since=2026-12-01')).json()) as { activities: any[] };
    expect(body.activities).toHaveLength(2); // the ride is kept for Ironman plans, yoga is ignored
    expect(body.activities.find((a) => a.id === 'garmin-78')).toMatchObject({ sport: 'bike' });
    const run = body.activities.find((a) => a.id === 'garmin-77');
    expect(run).toMatchObject({ id: 'garmin-77', sport: 'run', date: '2026-12-10', startTime: '2026-12-10T07:30:00', distanceM: 9050, avgHr: 151 });
    expect(run.laps).toEqual([
      { distanceM: 1000, durationS: 300 },
      { distanceM: 1000, durationS: 300 },
    ]);
  });

  it('forgets the link when Garmin sends a deregistration', async () => {
    await fetch(`${base}/garmin/webhooks/deregistrations?token=hook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ deregistrations: [{ userId: 'garmin-user-1' }] }),
    });
    const status = (await (await api('/v1/watch/garmin/status')).json()) as { connected: boolean };
    expect(status.connected).toBe(false);
  });
});

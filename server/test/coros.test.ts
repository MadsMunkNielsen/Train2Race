import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { Encoder, Profile } from '@garmin/fitsdk';
import type { FileIdMesg, RecordMesg, SessionMesg } from '@garmin/fitsdk';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { lapsFromCoros, parseSportRecords, toCorosCourse } from '../src/coros/mapper.js';
import { parseSse } from '../src/coros/mcp.js';
import type { Store } from '../src/store.js';
import { openTestStore } from './db.js';
import type { PlannedWorkout } from '../src/types.js';

const workout: PlannedWorkout = {
  id: 'w-2026-12-10',
  date: '2026-12-10',
  type: 'intervals',
  title: 'Pyramid intervals',
  subtitle: '400–800–1200–800–400 m',
  distanceKm: 8.6,
  durationMin: 44,
  blocks: [
    { kind: 'step', role: 'warmup', zone: 'easy', label: 'Warm up', duration: { kind: 'distance', meters: 2000 }, pace: { target: 345, fast: 330, slow: 360 } },
    {
      kind: 'repeat',
      count: 3,
      steps: [
        { kind: 'step', role: 'work', zone: 'interval', label: 'Interval', duration: { kind: 'distance', meters: 800 }, pace: { target: 255, fast: 251, slow: 259 } },
        { kind: 'step', role: 'recover', zone: 'walk', label: 'Walking rest', duration: { kind: 'time', seconds: 90 } },
      ],
    },
    { kind: 'step', role: 'cooldown', zone: 'easy', label: 'Cool down', duration: { kind: 'distance', meters: 1500 }, pace: { target: 345, fast: 330, slow: 360 } },
  ],
};

// Shaped like the live tool output (see the note at the top of src/coros/mapper.ts).
const RECORDS = `Sport Records — 2026-12-01 to 2026-12-11 (3 records)
========================

1. Outdoor Run — 2026-12-10
   Location: Pyramid intervals
   Time Window: startTimestamp=1796921400 | endTimestamp=1796924100
   Duration: 45:00 | Distance: 8.65 km
   Average Pace: 5:12 /km | Average Heart Rate: 152 bpm
   LabelId: 481221836600803431 | SportType: 100

2. Road Bike — 2026-12-10
   Time Window: startTimestamp=1796884200 | endTimestamp=1796887800
   Duration: 1:00:00 | Distance: 30.00 km
   LabelId: 481221836600803432 | SportType: 200

3. Hike — 2026-12-09
   Duration: 2:00:00 | Distance: 8.00 km
   LabelId: 481221836600803433 | SportType: 104`;

/** A 2 km run as a watch writes it: a record a second, with a 60 s pause after 1 km. */
function fitFile(): Uint8Array {
  const e = new Encoder();
  const t0 = Date.parse('2026-12-10T16:50:00Z');
  e.onMesg(Profile.MesgNum.FILE_ID, { manufacturer: 'development', product: 1, timeCreated: new Date(t0), type: 'activity' } as FileIdMesg);
  for (let i = 0; i <= 600; i++) {
    const t = t0 + (i <= 300 ? i : i + 60) * 1000;
    e.onMesg(Profile.MesgNum.RECORD, {
      timestamp: new Date(t),
      distance: (i * 2000) / 600,
      heartRate: 130 + Math.round(i / 20),
      enhancedAltitude: 20 + (i % 100) / 10,
      positionLat: Math.round((55.68 + i * 1e-5) / (180 / 2 ** 31)),
      positionLong: Math.round(12.57 / (180 / 2 ** 31)),
    } as RecordMesg);
  }
  e.onMesg(Profile.MesgNum.SESSION, { timestamp: new Date(t0 + 660_000), totalAscent: 42, maxHeartRate: 161, totalCalories: 150 } as SessionMesg);
  return e.close();
}
const FIT_URL = 'https://oss.coros.test/fit/481221836600803431.fit';

const LAPS = {
  lapGroups: [
    { type: 10, laps: [{ lapIndex: 1, distance: 100000, time: 300 }] },
    { type: 2, laps: [{ lapIndex: 1, distance: 200000, time: 690, avgHr: 140 }, { lapIndex: 2, distance: 80000, time: 204, avgHr: 171 }, { lapIndex: 3, distance: 40000, time: 170 }] },
  ],
};

describe('COROS mapping', () => {
  it('maps a workout to the COROS course format, paces slow → fast', () => {
    const c = toCorosCourse(workout, 'Train2Race')!;
    expect(c).toMatchObject({ sportType: 1, courseName: 'Pyramid intervals', courseDescription: '400–800–1200–800–400 m · Train2Race' });
    expect(c.sections[0]).toEqual({ sectionType: 1, targetType: 1, targetValue: 2000, intensityType: 2, intensityValueStart: 360, intensityValueEnd: 330 });
    expect(c.sections[1]).toEqual({
      intervalGroup: true,
      repeats: 3,
      sets: [
        { sectionType: 2, targetType: 1, targetValue: 800, intensityType: 2, intensityValueStart: 259, intensityValueEnd: 251 },
        { sectionType: 3, targetType: 2, targetValue: 90 },
      ],
    });
    expect(c.sections[2]).toMatchObject({ sectionType: 4, targetValue: 1500 });
  });

  it('sends a heart-rate range when the runner chose heart rate, and splits more than 20 repeats', () => {
    const step = { kind: 'step', role: 'run', zone: 'easy', label: 'Easy', duration: { kind: 'distance', meters: 8000 }, pace: { target: 330, fast: 325, slow: 335 }, hr: { low: 124, high: 148 } } as const;
    const course = toCorosCourse({ ...workout, blocks: [step, { kind: 'repeat', count: 24, steps: [{ ...step, role: 'work' }] }] }, 'Train2Race')!;
    expect(course.sections[0]).toMatchObject({ intensityType: 1, intensityValueStart: 124, intensityValueEnd: 148 });
    expect(course.sections.slice(1).map((g: any) => g.repeats)).toEqual([20, 4]);
  });

  it('maps rides with power, drops pace on a ride and sends no swims', () => {
    const bike = { kind: 'step', sport: 'bike', role: 'work', zone: 'pSweetSpot', label: 'Sweet spot', duration: { kind: 'distance', meters: 8000 }, power: { target: 215, low: 210, high: 220 } } as const;
    const brickRun = { kind: 'step', role: 'run', zone: 'easy', label: 'Run off the bike', duration: { kind: 'distance', meters: 3000 }, pace: { target: 330, fast: 325, slow: 335 } } as const;
    const ride = toCorosCourse({ ...workout, blocks: [bike, brickRun] }, 'Train2Race')!;
    expect(ride.sportType).toBe(2);
    expect(ride.sections[0]).toEqual({ sectionType: 2, targetType: 1, targetValue: 8000, intensityType: 4, intensityValueStart: 210, intensityValueEnd: 220 });
    expect(ride.sections[1]).toEqual({ sectionType: 2, targetType: 1, targetValue: 3000 });
    const swim = { kind: 'step', sport: 'swim', role: 'work', zone: 'sCss', label: 'CSS', duration: { kind: 'distance', meters: 400 }, swim: { target: 105, fast: 102, slow: 108 } } as const;
    expect(toCorosCourse({ ...workout, blocks: [swim] }, 'Train2Race')).toBeUndefined();
  });

  it('reads the text list of activities and the step laps', () => {
    const recs = parseSportRecords(RECORDS, 60);
    expect(recs.map((r) => r.activity.id)).toEqual(['coros-481221836600803431', 'coros-481221836600803432']); // the hike is skipped
    expect(recs[0]).toMatchObject({ labelId: '481221836600803431', sportType: 100 });
    expect(recs[0].activity).toEqual({
      id: 'coros-481221836600803431',
      source: 'coros',
      sport: 'run',
      name: 'Pyramid intervals',
      startTime: '2026-12-10T17:50:00',
      date: '2026-12-10',
      distanceM: 8650,
      durationS: 2700,
      avgHr: 152,
    });
    expect(recs[1].activity).toMatchObject({ sport: 'bike', name: 'Road Bike', distanceM: 30000, durationS: 3600 });
    expect(lapsFromCoros(LAPS)).toEqual([
      { distanceM: 2000, durationS: 690, avgHr: 140 },
      { distanceM: 800, durationS: 204, avgHr: 171 },
      { distanceM: 400, durationS: 170, avgHr: undefined },
    ]);
  });

  it('parses event-stream responses', () => {
    const msgs = parseSse('event: message\ndata: {"jsonrpc":"2.0","id":2,"result":{"ok":true}}\n\n: keep-alive\n\n');
    expect(msgs).toEqual([{ jsonrpc: '2.0', id: 2, result: { ok: true } }]);
  });
});

// ---------------------------------------------------------------------------
// Fake COROS: OAuth discovery + dynamic registration + token + MCP endpoint

const MCP = 'https://mcp.coros.test/mcp';
/** COROS's metadata names the regional instance as the resource; tokens and tool calls go there. */
const REGIONAL = 'https://mcpeu.coros.test/mcp';
const toolCalls: { name: string; args: any }[] = [];
let challenge = '';
let token = 'coros-access-1';
let expireNext = false;
let registered = 0;

const json = (status: number, data: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const sse = (data: unknown, headers: Record<string, string> = {}) =>
  new Response(`event: message\ndata: ${JSON.stringify(data)}\n\n`, {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream', ...headers },
  });

const fakeCoros: typeof fetch = async (input, init) => {
  const url = String(input);
  const method = init?.method ?? 'GET';
  if (url === 'https://mcp.coros.test/.well-known/oauth-protected-resource/mcp') {
    return json(200, { resource: REGIONAL, authorization_servers: ['https://auth.coros.test'] });
  }
  if (url === 'https://auth.coros.test/.well-known/oauth-authorization-server') {
    return json(200, {
      issuer: 'https://auth.coros.test',
      authorization_endpoint: 'https://auth.coros.test/authorize',
      token_endpoint: 'https://auth.coros.test/token',
      registration_endpoint: 'https://auth.coros.test/register',
      code_challenge_methods_supported: ['S256'],
    });
  }
  if (url === 'https://auth.coros.test/register' && method === 'POST') {
    registered++;
    const body = JSON.parse(String(init!.body));
    expect(body.redirect_uris).toEqual(['https://train2race.example.com/coros/oauth/callback']);
    expect(body.scope).toBe('openid mcp.tools offline_access');
    return json(201, { client_id: 'dyn-client-1' });
  }
  if (url === 'https://auth.coros.test/token') {
    const p = new URLSearchParams(String(init!.body));
    expect(p.get('client_id')).toBe('dyn-client-1');
    if (p.get('grant_type') === 'authorization_code') {
      const c = createHash('sha256').update(p.get('code_verifier')!).digest('base64url');
      if (c !== challenge || p.get('code') !== 'coros-code') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: token, refresh_token: 'coros-refresh-1', expires_in: 3600 });
    }
    token = 'coros-access-2';
    return json(200, { access_token: token, refresh_token: 'coros-refresh-2', expires_in: 3600 });
  }
  if (url === FIT_URL) return new Response(Buffer.from(fitFile()), { status: 200 });
  if (url === REGIONAL && method === 'POST') {
    const headers = init!.headers as Record<string, string>;
    if (headers.Authorization !== `Bearer ${token}` || expireNext) {
      expireNext = false;
      return new Response('expired', { status: 401 });
    }
    const msg = JSON.parse(String(init!.body));
    if (msg.method === 'initialize') {
      return sse({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} } } }, { 'Mcp-Session-Id': 'sess-1' });
    }
    expect(headers['Mcp-Session-Id']).toBe('sess-1');
    if (msg.method === 'notifications/initialized') return new Response(null, { status: 202 });
    if (msg.method === 'tools/call') {
      const { name, arguments: args } = msg.params;
      toolCalls.push({ name, args });
      const reply = (structuredContent: unknown) => json(200, { jsonrpc: '2.0', id: msg.id, result: { content: [], structuredContent } });
      switch (name) {
        case 'createScheduledWorkout': {
          const text = `Workout created and scheduled on ${args.date}.\nidInPlan: ${args.date.slice(-2)}\nOther training on this date: none.`;
          return json(200, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text }] } });
        }
        case 'updateScheduledWorkout':
          return reply({ ok: true });
        case 'querySportRecords':
          return sse({ jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: RECORDS }] } });
        case 'queryActivityLapData':
          return reply(args.labelId === '481221836600803431' ? LAPS : { lapGroups: [] });
        case 'queryActivityFitFileDownloadUrls': {
          const text = args.labelId === '481221836600803431' ? `FIT file for ${args.labelId}:\n${FIT_URL}` : 'No FIT file for this activity.';
          return json(200, { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text }] } });
        }
      }
    }
    return json(200, { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'unknown' } });
  }
  return json(404, {});
};

describe('server with a fake COROS', () => {
  let server: Server;
  let base = '';
  let apiToken = '';
  const clock = Date.parse('2026-12-11T09:00:00Z');
  const cfg = loadConfig({ DEV_LOGIN: '1', PUBLIC_BASE_URL: 'https://train2race.example.com', COROS_MCP_URL: MCP } as NodeJS.ProcessEnv);
  let store: Store;
  const api = (path: string, init: RequestInit = {}) =>
    fetch(base + path, {
      redirect: 'manual',
      ...init,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiToken}`, ...(init.headers ?? {}) },
    });

  beforeAll(async () => {
    store = await openTestStore();
    const app = createApp({ cfg, store, fetchFn: fakeCoros, now: () => clock, log: () => undefined });
    server = app.listen(0);
    await new Promise((r) => server.once('listening', r));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const res = await fetch(base + '/v1/auth/dev', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ devId: 'coros-test' }) });
    apiToken = ((await res.json()) as { token: string }).token;
  });
  afterAll(async () => {
    server.close();
    await store.close();
  });

  it('connects with discovery, dynamic registration and PKCE', async () => {
    const res = await api('/v1/watch/coros/connect', { method: 'POST', body: JSON.stringify({ appRedirectUri: 'runplan://watch-connected' }) });
    const { authorizeUrl } = (await res.json()) as { authorizeUrl: string };
    const u = new URL(authorizeUrl);
    expect(u.origin + u.pathname).toBe('https://auth.coros.test/authorize');
    expect(u.searchParams.get('client_id')).toBe('dyn-client-1');
    expect(u.searchParams.get('resource')).toBe(REGIONAL);
    expect(u.searchParams.get('scope')).toBe('openid mcp.tools offline_access');
    expect(u.searchParams.get('code_challenge_method')).toBe('S256');
    challenge = u.searchParams.get('code_challenge')!;
    const cb = await fetch(`${base}/coros/oauth/callback?code=coros-code&state=${u.searchParams.get('state')}`, { redirect: 'manual' });
    expect(cb.headers.get('location')).toBe('runplan://watch-connected?status=connected');
    expect(((await (await api('/v1/watch/coros/status')).json()) as { connected: boolean }).connected).toBe(true);
    // a second connect reuses the registered client
    await api('/v1/watch/coros/connect', { method: 'POST', body: JSON.stringify({ appRedirectUri: 'runplan://watch-connected' }) });
    expect(registered).toBe(1);
  });

  it('creates a scheduled workout on the date, then updates it in place', async () => {
    toolCalls.length = 0;
    const first = (await (await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'PUT', body: JSON.stringify({ workout }) })).json()) as any;
    expect(first).toMatchObject({ externalId: '10', scheduleId: '20261210' });
    expect(toolCalls[0]).toMatchObject({ name: 'createScheduledWorkout', args: { date: '20261210', course: { sportType: 1 } } });
    await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'PUT', body: JSON.stringify({ workout: { ...workout, subtitle: 'changed' } }) });
    expect(toolCalls[1]).toMatchObject({ name: 'updateScheduledWorkout', args: { date: '20261210', idInPlan: '10' } });
  });

  it('creates a new entry when a session moves and says to remove the old one', async () => {
    const moved = (await (await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'PUT', body: JSON.stringify({ workout: { ...workout, date: '2026-12-12' } }) })).json()) as any;
    expect(moved.externalId).toBe('12');
    expect(moved.note).toMatch(/2026-12-10/);
    const del = (await (await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'DELETE' })).json()) as any;
    expect(del.note).toMatch(/COROS app/);
  });

  it('polls runs and rides with laps, and refreshes an expired token', async () => {
    expireNext = true;
    toolCalls.length = 0;
    const body = (await (await api('/v1/activities?since=2026-12-01&tz=60')).json()) as { activities: any[] };
    expect(token).toBe('coros-access-2'); // refreshed after a 401
    expect(body.activities).toHaveLength(2);
    const run = body.activities.find((a) => a.id === 'coros-481221836600803431');
    expect(run).toMatchObject({ source: 'coros', sport: 'run', date: '2026-12-10', startTime: '2026-12-10T17:50:00', distanceM: 8650 });
    expect(run.laps).toHaveLength(3);
    expect(body.activities.find((a) => a.id === 'coros-481221836600803432')).toMatchObject({ sport: 'bike', distanceM: 30000 });
    expect(toolCalls.find((c) => c.name === 'querySportRecords')!.args).toEqual({ startDate: '20261201', limit: 50 });
    // Charts from the FIT file: distance, timer time without the pause, heart rate, elevation, route.
    expect(run.series.length).toBeGreaterThan(100);
    const last = run.series.at(-1);
    expect(last.slice(0, 2)).toEqual([2000, 599]); // the 60 s pause (and the second around it) left out
    expect(run.series[0][2]).toBe(130);
    expect(run.series[0][3]).toBe(20);
    expect(run.route[0]).toEqual([55.68, 12.57]);
    expect(run).toMatchObject({ elevationGainM: 42, maxHr: 161, calories: 150 });
    // a second sync fetches neither laps nor the FIT file again for a run that has its charts
    toolCalls.length = 0;
    await api('/v1/activities?since=2026-12-01');
    expect(toolCalls.filter((c) => c.name === 'queryActivityLapData')).toHaveLength(0);
    expect(toolCalls.filter((c) => c.name === 'queryActivityFitFileDownloadUrls').map((c) => c.args.labelId)).toEqual(['481221836600803432']);
  });

  it('adds the charts to a run stored before they were fetched', async () => {
    const id = 'coros-481221836600803431';
    const me = (await (await api('/v1/me')).json()) as { user: { id: string } };
    const bucket = `coros:${me.user.id}`;
    const old = (await store.getActivity(bucket, id))!;
    const { series, route, ...bare } = old;
    await store.upsertActivity(bucket, bare, false);
    const body = (await (await api('/v1/activities?since=2026-12-01&tz=60')).json()) as { activities: any[] };
    const run = body.activities.find((a) => a.id === id);
    expect(run.series).toHaveLength(series!.length);
    expect(run.laps).toHaveLength(3);
  });
});

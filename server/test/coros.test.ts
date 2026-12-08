import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { fromCorosRecord, lapsFromCoros, toCorosCourse } from '../src/coros/mapper.js';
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

describe('COROS mapping', () => {
  it('maps a workout to a course with distance steps and pace targets', () => {
    const c = toCorosCourse(workout, 'RunPlan');
    expect(c.sportType).toBe(1);
    expect(c.sections.map((s) => s.type)).toEqual(['warmup', 'repeat', 'cooldown']);
    expect(c.sections[1]).toMatchObject({ repeat: 3 });
    expect(c.sections[1].sections![0]).toMatchObject({ type: 'training', distance: 800, target: { from: 259, to: 251 } });
    expect(c.sections[1].sections![1]).toMatchObject({ type: 'recovery', time: 90 });
    expect(c.sections[1].sections![1].target).toBeUndefined();
    expect(c.sections[1].sections![1].distance).toBeUndefined();
  });

  it('sends a heart-rate range when the runner chose heart rate', () => {
    const course = toCorosCourse(
      { ...workout, blocks: [{ kind: 'step', role: 'run', zone: 'easy', label: 'Easy', duration: { kind: 'distance', meters: 8000 }, pace: { target: 330, fast: 325, slow: 335 }, hr: { low: 124, high: 148 } }] },
      'RunPlan',
    );
    expect(course.sections[0].target).toEqual({ type: 'heart_rate', unit: 'bpm', from: 124, to: 148 });
  });

  it('maps rides with power targets and swims with pace per 100 m', () => {
    const ride = toCorosCourse(
      {
        ...workout,
        blocks: [{ kind: 'step', sport: 'bike', role: 'work', zone: 'pSweetSpot', label: 'Sweet spot', duration: { kind: 'distance', meters: 8000 }, power: { target: 215, low: 210, high: 220 } }],
      },
      'RunPlan',
    );
    expect(ride.sportType).toBe(2);
    expect(ride.sections[0]).toMatchObject({ distance: 8000, target: { type: 'power', unit: 'watt', from: 210, to: 220 } });
    const swim = toCorosCourse(
      {
        ...workout,
        blocks: [{ kind: 'step', sport: 'swim', role: 'work', zone: 'sCss', label: 'CSS', duration: { kind: 'distance', meters: 400 }, swim: { target: 105, fast: 102, slow: 108 } }],
      },
      'RunPlan',
    );
    expect(swim.sportType).toBe(3);
    expect(swim.sections[0].target).toEqual({ type: 'pace', unit: 'sec_per_100m', from: 108, to: 102 });
  });

  it('reads activity records and laps with different field names', () => {
    const a = fromCorosRecord({ labelId: 'L1', sportType: 100, startTime: 1796884200, startTimezone: 60, distance: 8650, totalTime: 2700, avgHr: 152 })!;
    expect(a).toMatchObject({ id: 'coros-L1', source: 'coros', date: '2026-12-10', distanceM: 8650, durationS: 2700, avgHr: 152 });
    expect(lapsFromCoros({ data: { lapList: [{ distance: 1000, time: 300 }, { lapDistance: 1000, duration: 290 }] } })).toEqual([
      { distanceM: 1000, durationS: 300, avgHr: undefined },
      { distanceM: 1000, durationS: 290, avgHr: undefined },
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
    return json(200, { resource: MCP, authorization_servers: ['https://auth.coros.test'] });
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
    expect(body.redirect_uris).toEqual(['https://runplan.example.com/coros/oauth/callback']);
    return json(201, { client_id: 'dyn-client-1' });
  }
  if (url === 'https://auth.coros.test/token') {
    const p = new URLSearchParams(String(init!.body));
    expect(p.get('client_id')).toBe('dyn-client-1');
    expect(p.get('resource')).toBe(MCP);
    if (p.get('grant_type') === 'authorization_code') {
      const c = createHash('sha256').update(p.get('code_verifier')!).digest('base64url');
      if (c !== challenge || p.get('code') !== 'coros-code') return json(400, { error: 'invalid_grant' });
      return json(200, { access_token: token, refresh_token: 'coros-refresh-1', expires_in: 3600 });
    }
    token = 'coros-access-2';
    return json(200, { access_token: token, refresh_token: 'coros-refresh-2', expires_in: 3600 });
  }
  if (url === MCP && method === 'POST') {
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
        case 'createScheduledWorkout':
          return reply({ idInPlan: `p-${args.date}` });
        case 'updateScheduledWorkout':
          return reply({ ok: true });
        case 'querySportRecords':
          return sse({
            jsonrpc: '2.0',
            id: msg.id,
            result: {
              content: [
                {
                  type: 'text',
                  text: JSON.stringify({
                    records: [
                      { labelId: 'run-1', sportType: 100, name: 'Run', startTime: 1796884200, startTimezone: 60, distance: 8650, totalTime: 2700, avgHr: 152 },
                      { labelId: 'bike-1', sportType: 200, name: 'Bike', startTime: 1796884200, distance: 30000, totalTime: 3600 },
                    ],
                  }),
                },
              ],
            },
          });
        case 'queryActivityLapData':
          return reply({ laps: [{ distance: 2000, time: 690 }, { distance: 800, time: 204 }, { distance: 400, time: 170 }] });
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
  const cfg = loadConfig({ DEV_LOGIN: '1', PUBLIC_BASE_URL: 'https://runplan.example.com', COROS_MCP_URL: MCP } as NodeJS.ProcessEnv);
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
    expect(u.searchParams.get('resource')).toBe(MCP);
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
    expect(first).toMatchObject({ externalId: 'p-20261210', scheduleId: '20261210' });
    expect(toolCalls[0]).toMatchObject({ name: 'createScheduledWorkout', args: { date: '20261210', course: { sportType: 1 } } });
    await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'PUT', body: JSON.stringify({ workout: { ...workout, subtitle: 'changed' } }) });
    expect(toolCalls[1]).toMatchObject({ name: 'updateScheduledWorkout', args: { date: '20261210', idInPlan: 'p-20261210' } });
  });

  it('creates a new entry when a session moves and says to remove the old one', async () => {
    const moved = (await (await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'PUT', body: JSON.stringify({ workout: { ...workout, date: '2026-12-12' } }) })).json()) as any;
    expect(moved.externalId).toBe('p-20261212');
    expect(moved.note).toMatch(/2026-12-10/);
    const del = (await (await api(`/v1/watch/coros/workouts/${workout.id}`, { method: 'DELETE' })).json()) as any;
    expect(del.note).toMatch(/COROS app/);
  });

  it('polls runs and rides with laps, and refreshes an expired token', async () => {
    expireNext = true;
    toolCalls.length = 0;
    const body = (await (await api('/v1/activities?since=2026-12-01')).json()) as { activities: any[] };
    expect(token).toBe('coros-access-2'); // refreshed after a 401
    expect(body.activities).toHaveLength(2);
    const run = body.activities.find((a) => a.id === 'coros-run-1');
    expect(run).toMatchObject({ source: 'coros', sport: 'run', date: '2026-12-10', distanceM: 8650 });
    expect(run.laps).toHaveLength(3);
    expect(body.activities.find((a) => a.id === 'coros-bike-1')).toMatchObject({ sport: 'bike', distanceM: 30000 });
    expect(toolCalls.find((c) => c.name === 'querySportRecords')!.args).toMatchObject({ startDate: '20261201', endDate: '20261211' });
    // a second sync does not fetch laps again
    toolCalls.length = 0;
    await api('/v1/activities?since=2026-12-01');
    expect(toolCalls.filter((c) => c.name === 'queryActivityLapData')).toHaveLength(0);
  });
});

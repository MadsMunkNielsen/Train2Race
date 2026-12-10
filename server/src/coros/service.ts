import type { Config } from '../config.js';
import { createPkce, randomState } from '../garmin/oauth.js';
import type { FetchFn } from '../garmin/oauth.js';
import type { CorosLink, PendingAuth, Store } from '../store.js';
import type { CompletedActivity, PlannedWorkout } from '../types.js';
import { McpAuthError, McpClient } from './mcp.js';
import { firstUrl, fromFit } from './fit.js';
import { corosDate, lapsFromCoros, parseSportRecords, toCorosCourse } from './mapper.js';
import { corosAuthorizeUrl, corosClient, corosExchangeCode, corosRefresh } from './oauth.js';

export class CorosNotConnected extends Error {}

const ymd = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function extractId(r: any): string | undefined {
  // Usually text, e.g. "idInPlan: 3".
  if (typeof r === 'string') return r.match(/idInPlan\W+(\d+)/i)?.[1];
  for (const o of [r, r?.data, r?.result, r?.workout, r?.schedule]) {
    const v = o?.idInPlan ?? o?.id ?? o?.scheduleId ?? o?.workoutId;
    if (v !== undefined && v !== null && typeof v !== 'object') return String(v);
  }
  return undefined;
}

/**
 * COROS through its official MCP endpoint (self-service OAuth, no partner
 * approval needed). Workouts go straight onto the COROS calendar; runs are
 * polled when the app syncs, because this route has no webhooks.
 */
export class CorosService {
  constructor(
    private cfg: Config,
    private store: Store,
    private fetchFn: FetchFn,
    private now: () => number,
  ) {}

  async status(appUserId: string) {
    return { connected: !!(await this.store.getCorosLink(appUserId)), permissions: [] as string[] };
  }

  async startAuth(appUserId: string, appRedirectUri: string): Promise<string> {
    const client = await corosClient(this.cfg, this.store, this.fetchFn);
    const { codeVerifier, codeChallenge } = createPkce();
    const state = randomState();
    await this.store.putPending({ state, provider: 'coros', appUserId, codeVerifier, appRedirectUri, createdAt: this.now() });
    return corosAuthorizeUrl(client, state, codeChallenge);
  }

  async finishAuth(pending: PendingAuth, code: string): Promise<void> {
    const client = await corosClient(this.cfg, this.store, this.fetchFn);
    const t = await corosExchangeCode(client, this.fetchFn, code, pending.codeVerifier, this.now());
    await this.store.putCorosLink({ appUserId: pending.appUserId, ...t, connectedAt: new Date(this.now()).toISOString() });
  }

  async disconnect(appUserId: string) {
    // COROS has no revoke call on this route; the user can remove access in the COROS app.
    await this.store.deleteCorosLink(appUserId);
  }

  private async refresh(link: CorosLink): Promise<CorosLink> {
    if (!link.refreshToken) throw new CorosNotConnected('COROS sign-in expired. Connect COROS again.');
    const client = await corosClient(this.cfg, this.store, this.fetchFn);
    const t = await corosRefresh(client, this.fetchFn, link.refreshToken, this.now());
    const next = { ...link, ...t, refreshToken: t.refreshToken ?? link.refreshToken };
    await this.store.putCorosLink(next);
    return next;
  }

  /** Runs fn with an MCP session, refreshing the token before expiry and once on 401. */
  async withMcp<T>(appUserId: string, fn: (mcp: McpClient) => Promise<T>): Promise<T> {
    let link = await this.store.getCorosLink(appUserId);
    if (!link) throw new CorosNotConnected('COROS is not connected');
    if (link.accessTokenExpiresAt <= this.now()) link = await this.refresh(link);
    const url = (await corosClient(this.cfg, this.store, this.fetchFn)).resource ?? this.cfg.coros.mcpUrl;
    const open = (l: CorosLink) => new McpClient(url, l.accessToken, this.fetchFn, this.cfg.garmin.providerName);
    try {
      return await fn(open(link));
    } catch (e) {
      if (!(e instanceof McpAuthError)) throw e;
      link = await this.refresh(link);
      return fn(open(link));
    }
  }

  async upsertWorkout(appUserId: string, localId: string, workout: PlannedWorkout) {
    const course = toCorosCourse(workout, this.cfg.garmin.providerName);
    if (!course) return { externalId: 'not-sent', scheduleId: '', note: 'COROS does not take swim sessions from apps. Do this one from the Train2Race app.' };
    const date = corosDate(workout.date);
    const existing = await this.store.getCorosWorkout(appUserId, localId);
    return this.withMcp(appUserId, async (mcp) => {
      let idInPlan: string;
      let note: string | undefined;
      if (existing && existing.date === workout.date) {
        await mcp.callTool('updateScheduledWorkout', { date, idInPlan: existing.idInPlan, course });
        idInPlan = existing.idInPlan;
      } else {
        const r = await mcp.callTool('createScheduledWorkout', { date, course });
        idInPlan = extractId(r) ?? `${date}-${localId}`;
        if (existing) {
          note = `This session moved. Remove the old one on ${existing.date} in the COROS app; COROS does not let apps delete sessions.`;
        }
      }
      await this.store.putCorosWorkout({ appUserId, localId, date: workout.date, idInPlan, updatedAt: new Date(this.now()).toISOString() });
      return { externalId: idInPlan, scheduleId: date, note };
    });
  }

  async deleteWorkout(appUserId: string, localId: string) {
    const existing = await this.store.getCorosWorkout(appUserId, localId);
    await this.store.deleteCorosWorkout(appUserId, localId);
    return existing
      ? { note: `Remove the session on ${existing.date} in the COROS app; COROS does not let apps delete sessions.` }
      : {};
  }

  /** Per-point data from the activity's FIT file (heart rate, elevation, GPS), or nothing if COROS has none. */
  private async fitData(mcp: McpClient, labelId: string, sportType: number) {
    try {
      const url = firstUrl(await mcp.callTool('queryActivityFitFileDownloadUrls', { labelId, sportType }));
      if (!url) return undefined;
      // COROS storage: the link itself is the permission, no token.
      const res = await this.fetchFn(url);
      return res.ok ? fromFit(new Uint8Array(await res.arrayBuffer())) : undefined;
    } catch {
      return undefined; // charts are optional
    }
  }

  /** Polls COROS for runs since a date, stores new ones (with laps) and returns all stored runs. `utcOffsetMin`: the athlete's time zone. */
  async activities(appUserId: string, since: string, utcOffsetMin = 0): Promise<CompletedActivity[]> {
    const bucket = `coros:${appUserId}`;
    const from = since > ymd(this.now() - 30 * 86_400_000) ? since : ymd(this.now() - 30 * 86_400_000);
    await this.withMcp(appUserId, async (mcp) => {
      const text = await mcp.callTool('querySportRecords', { startDate: corosDate(from), limit: 50 });
      for (const { labelId, sportType, activity: act } of parseSportRecords(text, utcOffsetMin)) {
        // Stored before the FIT download existed, or when it failed: try for the charts again.
        // ponytail: retried on every sync while the record is in the window; COROS allows 50 FIT files a day.
        const stored = await this.store.getActivity(bucket, act.id);
        if (stored?.series) continue;
        if (!stored) {
          try {
            const laps = lapsFromCoros(await mcp.callTool('queryActivityLapData', { labelId, sportType }));
            if (laps) act.laps = laps;
          } catch {
            // laps are optional
          }
        }
        const fit = await this.fitData(mcp, labelId, sportType);
        if (stored && !fit) continue;
        await this.store.upsertActivity(bucket, { ...(stored ?? act), ...fit });
      }
    });
    return this.store.listActivities(bucket, since);
  }
}

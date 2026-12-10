import { GARMIN_PATHS } from '../config.js';
import type { Config } from '../config.js';
import type { GarminLink, Store } from '../store.js';
import { refreshTokens } from './oauth.js';
import type { FetchFn } from './oauth.js';
import type { GarminWorkout } from './workoutMapper.js';

export class GarminApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * Calls Garmin on behalf of one linked user. Refreshes the access token
 * shortly before it expires and once more on a 401.
 */
export class GarminApi {
  constructor(
    private cfg: Config,
    private store: Store,
    private fetchFn: FetchFn,
    private link: GarminLink,
    private now: () => number = Date.now,
  ) {}

  private async ensureFresh(force = false) {
    if (!force && this.link.accessTokenExpiresAt > this.now()) return;
    const t = await refreshTokens(this.cfg, this.fetchFn, this.link.refreshToken, this.now());
    this.link = { ...this.link, ...t };
    await this.store.putLink(this.link);
  }

  async request<T>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
    await this.ensureFresh();
    const res = await this.fetchFn(`${this.cfg.garmin.apiBase}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.link.accessToken}`,
        Accept: 'application/json',
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (res.status === 401 && !retried) {
      await this.ensureFresh(true);
      return this.request<T>(method, path, body, true);
    }
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new GarminApiError(res.status, `Garmin ${method} ${path} failed (${res.status}) ${text.slice(0, 200)}`);
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    if (!text) return undefined as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      return text as T;
    }
  }

  async userId(): Promise<string> {
    const r = await this.request<{ userId: string }>('GET', GARMIN_PATHS.userId);
    return String(r.userId);
  }

  async permissions(): Promise<string[]> {
    const r = await this.request<string[] | { permissions?: string[] }>('GET', GARMIN_PATHS.permissions);
    return Array.isArray(r) ? r : (r?.permissions ?? []);
  }

  /** Removes the user's consent for this app in Garmin Connect. */
  async deregister(): Promise<void> {
    await this.request('DELETE', GARMIN_PATHS.registration);
  }

  async createWorkout(w: GarminWorkout): Promise<string> {
    const r = await this.request<{ workoutId?: number | string } | number>('POST', GARMIN_PATHS.workoutCreate, w);
    const id = typeof r === 'object' && r ? r.workoutId : r;
    if (id === undefined || id === null) throw new GarminApiError(502, 'Garmin did not return a workoutId');
    return String(id);
  }

  async deleteWorkout(workoutId: string): Promise<void> {
    await this.ignore(() => this.request('DELETE', GARMIN_PATHS.workout(workoutId)), 404);
  }

  async scheduleWorkout(workoutId: string, date: string): Promise<string> {
    const r = await this.request<{ scheduleId?: number | string } | number | string>('POST', GARMIN_PATHS.schedule, {
      workoutId: Number(workoutId),
      date,
    });
    const id = typeof r === 'object' && r ? r.scheduleId : r;
    if (id === undefined || id === null) throw new GarminApiError(502, 'Garmin did not return a scheduleId');
    return String(id);
  }

  async deleteSchedule(scheduleId: string): Promise<void> {
    await this.ignore(() => this.request('DELETE', GARMIN_PATHS.scheduleItem(scheduleId)), 404);
  }

  /**
   * Pushes only carry uploads made after the user connected. This asks Garmin to send the last
   * `days` of activities (summaries and details) to the webhooks as well. 30 days is the most one
   * request may cover. A 409 means that window was already asked for.
   */
  async backfill(days = 30): Promise<void> {
    const end = Math.floor(this.now() / 1000);
    const q = `?summaryStartTimeInSeconds=${end - days * 86400}&summaryEndTimeInSeconds=${end}`;
    for (const kind of ['activities', 'activityDetails'] as const) {
      await this.ignore(() => this.request('GET', GARMIN_PATHS.backfill(kind) + q), 409);
    }
  }

  private async ignore(fn: () => Promise<unknown>, status: number) {
    try {
      await fn();
    } catch (e) {
      if (e instanceof GarminApiError && e.status === status) return;
      throw e;
    }
  }
}

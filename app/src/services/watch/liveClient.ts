import * as Linking from 'expo-linking';
import * as WebBrowser from 'expo-web-browser';
import { getSessionToken } from '../account/session';
import type { CompletedActivity, ISODate, PlannedWorkout } from '@/engine';
import { PROVIDER_LABEL } from './types';
import type { PushResult, WatchClient, WatchProvider, WatchStatus } from './types';

// Talks to the Train2Race server (see /server). The server holds the Garmin and
// COROS credentials and tokens, maps workouts to each platform's format and
// collects the runs recorded on the watch.

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** 'signed_out' or 'apple_required' when the server wants a (new) Sign in with Apple. */
    public code?: string,
  ) {
    super(message);
  }
}

export class LiveWatchClient implements WatchClient {
  constructor(
    private baseUrl: string,
    private provider: WatchProvider,
  ) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
  }

  private get root() {
    return `/v1/watch/${this.provider}`;
  }

  /** The session from Sign in with Apple (Settings → Your watch). */
  private async token(): Promise<string> {
    const token = await getSessionToken(this.baseUrl);
    if (!token) throw new ApiError(401, 'Sign in with Apple to connect your watch.', 'signed_out');
    return token;
  }

  private async req<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = await this.token();
    const res = await fetch(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${token}`,
        ...(init.headers ?? {}),
      },
    });
    if (!res.ok) {
      let msg = `Server error ${res.status}`;
      let code: string | undefined;
      try {
        const body = (await res.json()) as { error?: string; code?: string };
        if (body.error) msg = body.error;
        code = body.code;
      } catch {
        // ignore
      }
      throw new ApiError(res.status, msg, code);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  }

  status(): Promise<WatchStatus> {
    return this.req<WatchStatus>(`${this.root}/status`);
  }

  async connect(): Promise<boolean> {
    // In Expo Go this is exp://…/--/watch-connected, in a build runplan://watch-connected
    const appRedirectUri = Linking.createURL('watch-connected');
    const { authorizeUrl } = await this.req<{ authorizeUrl: string }>(`${this.root}/connect`, {
      method: 'POST',
      body: JSON.stringify({ appRedirectUri }),
    });
    const result = await WebBrowser.openAuthSessionAsync(authorizeUrl, appRedirectUri);
    if (result.type !== 'success') return false;
    const { queryParams } = Linking.parse(result.url);
    if (queryParams?.status !== 'connected') {
      throw new Error(String(queryParams?.message ?? `${PROVIDER_LABEL[this.provider]} did not grant access`));
    }
    return true;
  }

  async disconnect(): Promise<void> {
    await this.req<void>(this.root, { method: 'DELETE' });
  }

  upsertWorkout(workout: PlannedWorkout): Promise<PushResult> {
    return this.req<PushResult>(`${this.root}/workouts/${encodeURIComponent(workout.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ workout }),
    });
  }

  async deleteWorkout(workoutId: string): Promise<void> {
    await this.req<void>(`${this.root}/workouts/${encodeURIComponent(workoutId)}`, { method: 'DELETE' });
  }

  async fetchActivities(since: ISODate): Promise<CompletedActivity[]> {
    const body = await this.req<{ activities: CompletedActivity[] }>(`/v1/activities?since=${since}&tz=${-new Date().getTimezoneOffset()}`);
    return body.activities;
  }
}

import { Platform } from 'react-native';
import { create } from 'zustand';
import { addDays, hasBike, hasRun, indoorVersion, todayISO, treadmillVersion } from '@/engine';
import type { PlannedWorkout, WorkoutStep } from '@/engine';
import { useAppStore } from '@/store/appStore';
import type { WatchState } from '@/store/appStore';
import { ApiError, LiveWatchClient } from './watch/liveClient';
import type { WatchClient } from './watch/types';

/** Workouts are kept on the watch calendar this many days ahead. */
export const PUSH_WINDOW_DAYS = 7;

export const useSyncStore = create<{ syncing: boolean }>(() => ({ syncing: false }));

export function getWatchClient(g: WatchState = useAppStore.getState().watch): WatchClient {
  return new LiveWatchClient(g.serverUrl, g.provider);
}

/**
 * Web: the watch's consent page sends the browser back to the start page with
 * ?status=connected or ?status=error&message=… (see LiveWatchClient.connect). Call once on launch.
 */
export async function finishWebConnect(): Promise<void> {
  if (Platform.OS !== 'web') return;
  const q = new URLSearchParams(window.location.search);
  const status = q.get('status');
  if (!status) return;
  window.history.replaceState(null, '', window.location.pathname);
  const { setWatch } = useAppStore.getState();
  if (status !== 'connected') {
    setWatch({ lastError: q.get('message') ?? 'Could not connect your watch.' });
    return;
  }
  setWatch({ connected: true, lastError: undefined });
  await syncWatch();
}

/** The indoor version of a session: rides on a trainer and runs on a treadmill, in minutes instead of km. */
export function indoorBlocks(w: PlannedWorkout): PlannedWorkout['blocks'] {
  let blocks = w.blocks;
  if (hasBike(blocks)) blocks = indoorVersion(blocks);
  if (w.type !== 'race' && hasRun(blocks)) blocks = treadmillVersion(blocks);
  return blocks;
}

/** Whether a session has an indoor version (trainer or treadmill). */
export function canGoIndoors(w: PlannedWorkout): boolean {
  return w.type !== 'race' && w.type !== 'swim' && (hasBike(w.blocks) || hasRun(w.blocks));
}

/**
 * ± s/km the watch allows around each target pace (Garmin and COROS alike). Wider than the band the
 * app judges runs by, so the watch doesn't nag over a few seconds.
 */
export const WATCH_PACE_TOLERANCE = 10;

const watchPace = (s: WorkoutStep): WorkoutStep =>
  s.pace ? { ...s, pace: { ...s.pace, fast: s.pace.target - WATCH_PACE_TOLERANCE, slow: s.pace.target + WATCH_PACE_TOLERANCE } } : s;

/** The version of a session that goes to the watch: the indoor one when chosen, with the watch's pace band. */
export function watchVersion(w: PlannedWorkout): PlannedWorkout {
  const blocks = useAppStore.getState().indoor?.[w.id] && canGoIndoors(w) ? indoorBlocks(w) : w.blocks;
  return { ...w, blocks: blocks.map((b) => (b.kind === 'step' ? watchPace(b) : { ...b, steps: b.steps.map(watchPace) })) };
}

/** Stable fingerprint of what the watch would show. */
export function workoutHash(w: PlannedWorkout): string {
  const v = watchVersion(w);
  const text = JSON.stringify([v.date, v.slot ?? '', v.title, v.subtitle, v.blocks]);
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

export type WatchSyncState = 'synced' | 'outdated' | 'notSynced' | 'error';

/** Gym sessions stay in the app (no watch format for them yet). */
const onWatch = (w: PlannedWorkout) => w.type !== 'gym';

/** Watch calendar state of a workout; undefined when no watch is connected. */
export function useWatchSyncState(w: PlannedWorkout | undefined): WatchSyncState | undefined {
  const rec = useAppStore((s) => (w ? s.watch.records[w.id] : undefined));
  const connected = useAppStore((s) => s.watch.connected);
  if (!w || !connected || !onWatch(w)) return undefined;
  if (!rec) return 'notSynced';
  if (rec.error) return 'error';
  return rec.hash === workoutHash(w) ? 'synced' : 'outdated';
}

export async function pushWorkout(w: PlannedWorkout, client = getWatchClient()): Promise<void> {
  const { setSyncRecord } = useAppStore.getState();
  try {
    const res = await client.upsertWorkout(watchVersion(w));
    setSyncRecord(w.id, {
      hash: workoutHash(w),
      date: w.date,
      externalId: res.externalId,
      scheduleId: res.scheduleId,
      note: res.note,
      syncedAt: new Date().toISOString(),
    });
  } catch (e) {
    setSyncRecord(w.id, {
      hash: '',
      date: w.date,
      syncedAt: new Date().toISOString(),
      error: e instanceof Error ? e.message : String(e),
    });
    throw e;
  }
}

/** Keeps the next 7 days of sessions on the watch calendar in step with the plan. */
async function pushUpcoming(client: WatchClient): Promise<{ pushed: number; deleted: number }> {
  const { plan, watch, setSyncRecord, skipped, done } = useAppStore.getState();
  if (!plan) return { pushed: 0, deleted: 0 };
  const today = todayISO();
  const end = addDays(today, PUSH_WINDOW_DAYS - 1);
  // Skipped sessions, and sessions ticked off by hand, leave the watch calendar.
  const off = (w: PlannedWorkout) => !!skipped[w.id] || !!done[w.id] || !onWatch(w);
  const upcoming = plan.workouts.filter((w) => w.date >= today && w.date <= end && !off(w));
  let pushed = 0;
  for (const w of upcoming) {
    const rec = watch.records[w.id];
    if (rec && !rec.error && rec.hash === workoutHash(w)) continue;
    await pushWorkout(w, client);
    pushed++;
  }
  // Remove sessions that disappeared from the plan, were skipped, or were ticked off by hand.
  let deleted = 0;
  const ids = new Set(plan.workouts.filter((w) => !off(w)).map((w) => w.id));
  for (const [id, rec] of Object.entries(useAppStore.getState().watch.records)) {
    if (!ids.has(id) && rec.date >= today) {
      // A session that never reached the watch only needs forgetting.
      if (!rec.error) {
        await client.deleteWorkout(id);
        deleted++;
      }
      setSyncRecord(id, undefined);
    }
  }
  return { pushed, deleted };
}

export interface SyncSummary {
  pulled: number;
  pushed: number;
  deleted: number;
}

/** Pull new runs from the watch, then push upcoming sessions. Safe to call often. */
export async function syncWatch(): Promise<SyncSummary> {
  const state = useAppStore.getState();
  // A coach's phone shows an athlete's plan: only the athlete's own phone talks to their watch.
  if (!state.plan || !state.watch.connected || state.account?.username || useSyncStore.getState().syncing) {
    return { pulled: 0, pushed: 0, deleted: 0 };
  }
  useSyncStore.setState({ syncing: true });
  const client = getWatchClient();
  try {
    const last = state.activities.length ? state.activities[state.activities.length - 1].date : undefined;
    const since = last && last > state.plan.startDate ? addDays(last, -2) : state.plan.startDate;
    const acts = await client.fetchActivities(since);
    const before = useAppStore.getState().activities.length;
    useAppStore.getState().ingestActivities(acts);
    const pulled = useAppStore.getState().activities.length - before;
    const { pushed, deleted } = await pushUpcoming(client);
    useAppStore.getState().setWatch({ lastSyncAt: new Date().toISOString(), lastError: undefined });
    return { pulled, pushed, deleted };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) {
      // The session ended (signed out or the account deleted on another phone): sign in again.
      useAppStore.setState({ account: undefined });
      useAppStore.getState().setWatch({ lastError: 'You were signed out. Log in again.' });
    } else {
      useAppStore.getState().setWatch({ lastError: e instanceof Error ? e.message : String(e) });
    }
    throw e;
  } finally {
    useSyncStore.setState({ syncing: false });
  }
}

/** Removes every future session this app put on the watch calendar (used before a plan reset). */
export async function clearWatchCalendar(): Promise<void> {
  const { watch, setSyncRecord } = useAppStore.getState();
  if (!watch.connected) return;
  const client = getWatchClient();
  const today = todayISO();
  for (const [id, rec] of Object.entries(watch.records)) {
    if (rec.date < today) continue;
    try {
      await client.deleteWorkout(id);
    } catch {
      // best effort
    }
    setSyncRecord(id, undefined);
  }
}

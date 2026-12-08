import { addDays, simulateActivity, todayISO } from '@/engine';
import type { CompletedActivity, ISODate, PlannedWorkout } from '@/engine';
import { useAppStore } from '@/store/appStore';
import type { WatchClient, WatchStatus, PushResult } from './types';

// On-device stand-in for a watch so the whole app can be tried without a
// Garmin/COROS developer account or a server. Simulated runs appear for every
// planned session up to yesterday, with one lap per step like a real watch.

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

function seedFrom(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}

function seeded(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class DemoWatchClient implements WatchClient {
  async status(): Promise<WatchStatus> {
    return { connected: useAppStore.getState().watch.connected, permissions: ['WORKOUT_IMPORT', 'ACTIVITY_EXPORT'] };
  }

  async connect(): Promise<boolean> {
    await wait(500);
    return true;
  }

  async disconnect(): Promise<void> {
    await wait(200);
  }

  async upsertWorkout(workout: PlannedWorkout): Promise<PushResult> {
    await wait(60);
    const id = String(seedFrom(workout.id + JSON.stringify(workout.blocks)));
    return { externalId: `demo-${id}`, scheduleId: `demo-${workout.date}` };
  }

  async deleteWorkout(): Promise<void> {
    await wait(40);
  }

  async fetchActivities(since: ISODate): Promise<CompletedActivity[]> {
    await wait(400);
    const { plan, activities } = useAppStore.getState();
    if (!plan) return [];
    const have = new Set(activities.map((a) => a.id));
    const yesterday = addDays(todayISO(), -1);
    return plan.workouts
      .filter((w) => w.date >= since && w.date <= yesterday && !have.has(`demo-${w.id}`))
      .map((w) => simulateActivity(w, plan, { keySlowdown: 0, rand: seeded(seedFrom(w.id)) }));
  }
}

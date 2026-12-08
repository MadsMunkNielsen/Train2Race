import type { CompletedActivity } from '../types.js';
import type { CorosClientReg, CorosLink, CorosMapping, GarminLink, Store, WorkoutMapping } from '../store.js';

// Imports the JSON file the draft server used (DATA_FILE, default ./data/db.json).
// Device accounts keep their ids and session tokens, so installed apps stay signed in until
// they sign in with Apple, which then keeps their watch connections.

interface JsonData {
  users?: Record<string, { id: string; tokenHash: string; createdAt: string }>;
  links?: Record<string, GarminLink>;
  workouts?: Record<string, WorkoutMapping>;
  activities?: Record<string, Record<string, CompletedActivity>>;
  corosLinks?: Record<string, CorosLink>;
  corosWorkouts?: Record<string, CorosMapping>;
  corosClient?: CorosClientReg;
}

export interface ImportCounts {
  users: number;
  garminLinks: number;
  corosLinks: number;
  workouts: number;
  activities: number;
}

export async function importJsonData(store: Store, data: JsonData): Promise<ImportCounts> {
  const counts: ImportCounts = { users: 0, garminLinks: 0, corosLinks: 0, workouts: 0, activities: 0 };
  for (const u of Object.values(data.users ?? {})) {
    if (await store.getUser(u.id)) continue;
    await store.sql.query('INSERT INTO users (id, created_at) VALUES ($1, $2)', [u.id, u.createdAt]);
    await store.importSessionHash(u.id, u.tokenHash);
    counts.users++;
  }
  for (const l of Object.values(data.links ?? {})) {
    if (!(await store.getUser(l.appUserId)) || !l.garminUserId) continue;
    await store.putLink(l);
    counts.garminLinks++;
  }
  for (const l of Object.values(data.corosLinks ?? {})) {
    if (!(await store.getUser(l.appUserId))) continue;
    await store.putCorosLink(l);
    counts.corosLinks++;
  }
  for (const m of Object.values(data.workouts ?? {})) {
    if (!(await store.getUser(m.appUserId))) continue;
    await store.putWorkout(m);
    counts.workouts++;
  }
  for (const m of Object.values(data.corosWorkouts ?? {})) {
    if (!(await store.getUser(m.appUserId))) continue;
    await store.putCorosWorkout(m);
    counts.workouts++;
  }
  if (data.corosClient && !(await store.getCorosClient())) await store.putCorosClient(data.corosClient);
  for (const [bucket, acts] of Object.entries(data.activities ?? {})) {
    for (const a of Object.values(acts)) {
      await store.upsertActivity(bucket, a, false);
      counts.activities++;
    }
  }
  return counts;
}

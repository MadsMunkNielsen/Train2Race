import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { migrate, MIGRATIONS } from '../src/db/migrations.js';
import { importJsonData } from '../src/db/importJson.js';
import { openTestStore, reopenTestStore } from './db.js';

const dirs: string[] = [];
const tempDir = () => {
  const d = mkdtempSync(join(tmpdir(), 'train2race-db-'));
  dirs.push(d);
  return d;
};
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

const link = (appUserId: string) => ({
  appUserId,
  garminUserId: 'g-1',
  accessToken: 'garmin-access',
  refreshToken: 'garmin-refresh',
  accessTokenExpiresAt: 1,
  refreshTokenExpiresAt: 2,
  permissions: ['ACTIVITY_EXPORT'],
  connectedAt: '2026-12-01T00:00:00.000Z',
});

describe('database store', () => {
  it('migrates once and records the version', async () => {
    const store = await openTestStore();
    expect(await migrate(store.sql)).toEqual([]);
    const { rows } = await store.sql.query('SELECT version FROM schema_migrations ORDER BY version');
    expect(rows.map((r) => r.version)).toEqual(MIGRATIONS.map((m) => m.version));
    await store.close();
  });

  it('keeps data on disk between restarts', async () => {
    const dir = tempDir();
    const a = await openTestStore({ dir });
    const user = await a.createUser({ appleSub: 'apple-1', name: 'Ada' });
    const token = await a.createSession(user.id);
    await a.close();
    const b = await reopenTestStore({ dir });
    expect((await b.findUserBySession(token))?.name).toBe('Ada');
    await b.close();
  });

  it('encrypts watch tokens at rest when a key is set', async () => {
    const dir = tempDir();
    const a = await openTestStore({ dir, encryptionKey: 'secret' });
    const user = await a.createUser({ appleSub: 'apple-2' });
    await a.putLink(link(user.id));
    const { rows } = await a.sql.query('SELECT access_token, refresh_token FROM garmin_links');
    expect(rows[0].access_token).toMatch(/^enc:v1:/);
    expect(rows[0].access_token).not.toContain('garmin-access');
    expect((await a.getLink(user.id))?.accessToken).toBe('garmin-access');
    await a.close();
    const noKey = await reopenTestStore({ dir });
    await expect(noKey.getLink(user.id)).rejects.toThrow(/TOKEN_ENCRYPTION_KEY/);
    await noKey.close();
  });

  it('moves a Garmin account to the user who links it last', async () => {
    const s = await openTestStore();
    const u1 = await s.createUser({ appleSub: 'a' });
    const u2 = await s.createUser({ appleSub: 'b' });
    await s.putLink(link(u1.id));
    await s.putLink(link(u2.id));
    expect(await s.getLink(u1.id)).toBeUndefined();
    expect((await s.findLinkByGarminUser('g-1'))?.appUserId).toBe(u2.id);
    await s.close();
  });

  it('merges activity details into the summary and keeps laps', async () => {
    const s = await openTestStore();
    const base = { id: 'garmin-1', source: 'garmin' as const, date: '2026-12-03', startTime: '2026-12-03T07:00:00', distanceM: 5000, durationS: 1500 };
    await s.upsertActivity('g-1', { ...base, laps: [{ distanceM: 5000, durationS: 1500 }] });
    await s.upsertActivity('g-1', { ...base, avgHr: 150 });
    expect(await s.listActivities('g-1', '2026-12-01')).toEqual([{ ...base, avgHr: 150, laps: [{ distanceM: 5000, durationS: 1500 }] }]);
    expect(await s.listActivities('g-1', '2026-12-04')).toEqual([]);
    await s.close();
  });

  it('imports the JSON file of the draft server', async () => {
    const s = await openTestStore();
    const id = '6f1d7a52-8a5e-4a4c-9c34-2d2b8a9f0e11';
    const data = {
      users: { [id]: { id, tokenHash: createHash('sha256').update('device-token').digest('hex'), createdAt: '2026-11-01T00:00:00.000Z' } },
      links: { [id]: link(id) },
      workouts: { [`${id}:w-2026-12-10`]: { appUserId: id, localId: 'w-2026-12-10', date: '2026-12-10', garminWorkoutId: '9', scheduleId: '10', updatedAt: '2026-12-01T00:00:00.000Z' } },
      activities: { 'g-1': { 'garmin-5': { id: 'garmin-5', source: 'garmin' as const, date: '2026-12-02', startTime: '2026-12-02T06:00:00', distanceM: 6000, durationS: 1800 } } },
    };
    expect(await importJsonData(s, data)).toEqual({ users: 1, garminLinks: 1, corosLinks: 0, workouts: 1, activities: 1 });
    expect((await s.findUserBySession('device-token'))?.id).toBe(id);
    expect((await s.getWorkout(id, 'w-2026-12-10'))?.scheduleId).toBe('10');
    expect((await importJsonData(s, data)).users).toBe(0); // safe to run twice
    await s.close();
  });
});

import { Store } from '../src/store.js';
import type { StoreOptions } from '../src/store.js';

// Tests use an in-memory embedded Postgres. With TEST_DATABASE_URL set (npm run test:postgres)
// they run against that Postgres server instead, one file at a time, starting from empty tables.

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL || undefined;

const TABLES = 'users, sessions, apple_nonces, oauth_pending, garmin_links, garmin_workouts, coros_links, coros_workouts, coros_client, activities';

/** A fresh, empty store for a test. */
export async function openTestStore(opts: StoreOptions = {}): Promise<Store> {
  if (!TEST_DATABASE_URL) return Store.open(opts);
  const store = await Store.open({ ...opts, url: TEST_DATABASE_URL });
  await store.sql.exec(`TRUNCATE ${TABLES} CASCADE`);
  return store;
}

/** Opens the same database again (as after a restart), without emptying it. */
export function reopenTestStore(opts: StoreOptions = {}): Promise<Store> {
  return Store.open(TEST_DATABASE_URL ? { ...opts, url: TEST_DATABASE_URL } : opts);
}

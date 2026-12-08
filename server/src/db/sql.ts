import { mkdirSync } from 'node:fs';

// One small interface over two Postgres drivers:
//  - `pg` (node-postgres) for a hosted Postgres, when DATABASE_URL is set;
//  - PGlite, Postgres compiled to WebAssembly, for local runs and tests. It keeps its
//    files in a folder (DATA_DIR) or in memory, and needs no install.
// Both speak the same SQL, so the store and migrations are written once.

export interface Queryable {
  query<T = any>(text: string, params?: unknown[]): Promise<{ rows: T[] }>;
}

export interface Sql extends Queryable {
  readonly kind: 'postgres' | 'pglite';
  /** Runs a script of several statements (no parameters). */
  exec(text: string): Promise<void>;
  /** Runs fn in one transaction; it rolls back if fn throws. */
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface DatabaseOptions {
  /** postgres://… : use a Postgres server. */
  url?: string;
  /** Folder for the embedded database. Omit for an in-memory database (tests). */
  dir?: string;
}

export async function openDatabase(opts: DatabaseOptions): Promise<Sql> {
  if (opts.url) return openPostgres(opts.url);
  return openPglite(opts.dir);
}

async function openPostgres(url: string): Promise<Sql> {
  const { default: pg } = await import('pg');
  // BIGINT columns hold epoch milliseconds, which fit in a JS number.
  pg.types.setTypeParser(20, (v: string) => Number(v));
  const pool = new pg.Pool({ connectionString: url, max: Number(process.env.DATABASE_POOL_SIZE ?? 10) });
  return {
    kind: 'postgres',
    query: async <T>(text: string, params?: unknown[]) => (await pool.query(text, params as any[])) as unknown as { rows: T[] },
    exec: async (text) => {
      await pool.query(text);
    },
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const out = await fn({ query: async <T>(text: string, params?: unknown[]) => (await client.query(text, params as any[])) as unknown as { rows: T[] } });
        await client.query('COMMIT');
        return out;
      } catch (e) {
        await client.query('ROLLBACK');
        throw e;
      } finally {
        client.release();
      }
    },
    close: () => pool.end(),
  };
}

async function openPglite(dir?: string): Promise<Sql> {
  const { PGlite, types } = await import('@electric-sql/pglite');
  if (dir) mkdirSync(dir, { recursive: true });
  const db = new PGlite(dir ?? 'memory://', { parsers: { [types.INT8]: (v: string) => Number(v) } });
  await db.waitReady;
  return {
    kind: 'pglite',
    query: async (text, params) => db.query(text, params as any[]),
    exec: async (text) => {
      await db.exec(text);
    },
    tx: (fn) => db.transaction((tx) => fn({ query: async (text, params) => tx.query(text, params as any[]) })),
    close: () => db.close(),
  };
}

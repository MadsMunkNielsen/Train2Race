import type { Sql } from './sql.js';

// Schema changes, applied in order and recorded in schema_migrations. Never edit a
// migration that has shipped: add a new one.

export const MIGRATIONS: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
      CREATE TABLE users (
        id            uuid PRIMARY KEY,
        apple_sub     text UNIQUE,
        email         text,
        name          text,
        -- Apple refresh token (sealed), kept only to revoke Sign in with Apple when the account is deleted.
        apple_refresh text,
        created_at    timestamptz NOT NULL DEFAULT now()
      );

      CREATE TABLE sessions (
        token_hash   text PRIMARY KEY,
        user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        created_at   timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX sessions_user ON sessions(user_id);

      CREATE TABLE apple_nonces (
        nonce      text PRIMARY KEY,
        expires_at bigint NOT NULL
      );

      CREATE TABLE oauth_pending (
        state            text PRIMARY KEY,
        provider         text NOT NULL,
        user_id          uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        code_verifier    text NOT NULL,
        app_redirect_uri text NOT NULL,
        created_at       bigint NOT NULL
      );

      CREATE TABLE garmin_links (
        user_id            uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        garmin_user_id     text NOT NULL UNIQUE,
        access_token       text NOT NULL,
        refresh_token      text NOT NULL,
        access_expires_at  bigint NOT NULL,
        refresh_expires_at bigint NOT NULL,
        permissions        jsonb NOT NULL DEFAULT '[]',
        connected_at       timestamptz NOT NULL
      );

      CREATE TABLE garmin_workouts (
        user_id           uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        local_id          text NOT NULL,
        date              text NOT NULL,
        garmin_workout_id text NOT NULL,
        schedule_id       text NOT NULL,
        updated_at        timestamptz NOT NULL,
        PRIMARY KEY (user_id, local_id)
      );

      CREATE TABLE coros_links (
        user_id           uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        access_token      text NOT NULL,
        refresh_token     text,
        access_expires_at bigint NOT NULL,
        connected_at      timestamptz NOT NULL
      );

      CREATE TABLE coros_workouts (
        user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        local_id    text NOT NULL,
        date        text NOT NULL,
        id_in_plan  text NOT NULL,
        updated_at  timestamptz NOT NULL,
        PRIMARY KEY (user_id, local_id)
      );

      -- The OAuth client this server registered with COROS: one row.
      CREATE TABLE coros_client (
        id   int PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        data jsonb NOT NULL
      );

      -- Activities from the watch platforms. bucket is the Garmin user id, or coros:<user id>.
      CREATE TABLE activities (
        bucket     text NOT NULL,
        id         text NOT NULL,
        date       text NOT NULL,
        start_time text NOT NULL,
        data       jsonb NOT NULL,
        PRIMARY KEY (bucket, id)
      );
      CREATE INDEX activities_bucket_date ON activities(bucket, date);
    `,
  },
  {
    version: 2,
    name: 'email accounts and saved plans',
    sql: `
      -- Email and password sign-in. One password account per email (Apple accounts may share it).
      ALTER TABLE users ADD COLUMN password_hash text;
      CREATE UNIQUE INDEX users_login_email ON users (lower(email)) WHERE password_hash IS NOT NULL;

      -- The app's plan and progress, so an account finds its plan on any phone.
      CREATE TABLE user_state (
        user_id    uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
        data       jsonb NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now()
      );
    `,
  },
  {
    version: 3,
    name: 'coaches',
    sql: `
      -- A coach account has a username; athletes enter it in Settings to make it their coach.
      ALTER TABLE users ADD COLUMN username text;
      CREATE UNIQUE INDEX users_username ON users (lower(username)) WHERE username IS NOT NULL;
      ALTER TABLE users ADD COLUMN coach_id uuid REFERENCES users(id) ON DELETE SET NULL;
      CREATE INDEX users_coach ON users (coach_id) WHERE coach_id IS NOT NULL;
    `,
  },
];

/** Brings the schema up to date. Safe to run from several servers at once. */
export async function migrate(sql: Sql): Promise<number[]> {
  await sql.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    int PRIMARY KEY,
    name       text NOT NULL,
    applied_at timestamptz NOT NULL DEFAULT now()
  )`);
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    const ran = await sql.tx(async (q) => {
      // One server migrates at a time; the others wait, then see the version as done.
      await q.query('SELECT pg_advisory_xact_lock(727274)');
      const done = await q.query('SELECT 1 FROM schema_migrations WHERE version = $1', [m.version]);
      if (done.rows.length) return false;
      for (const statement of splitStatements(m.sql)) await q.query(statement);
      await q.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
      return true;
    });
    if (ran) applied.push(m.version);
  }
  return applied;
}

/** Splits a migration into statements (migrations contain no semicolons inside strings). */
function splitStatements(script: string): string[] {
  return script
    .split(/;\s*(?:\n|$)/)
    .map((s) => s.replace(/^\s*--.*$/gm, '').trim())
    .filter(Boolean);
}

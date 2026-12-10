import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { migrate } from './db/migrations.js';
import { Sealer } from './db/seal.js';
import { openDatabase } from './db/sql.js';
import type { DatabaseOptions, Queryable, Sql } from './db/sql.js';
import type { CompletedActivity } from './types.js';

// Persistence on Postgres (hosted, via DATABASE_URL) or embedded Postgres (PGlite) in a
// local folder or in memory. Schema: src/db/migrations.ts.

export interface AppUser {
  id: string;
  /** Apple's stable user id ("sub"). Missing only for device accounts from before Sign in with Apple. */
  appleSub?: string;
  email?: string;
  name?: string;
  /** Set for coach accounts: athletes enter it to make this account their coach. */
  username?: string;
  /** The athlete's coach, if they named one. */
  coachId?: string;
  createdAt: string;
}

export interface GarminLink {
  appUserId: string;
  garminUserId: string;
  accessToken: string;
  refreshToken: string;
  /** epoch ms */
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt: number;
  permissions: string[];
  connectedAt: string;
}

export interface PendingAuth {
  state: string;
  provider?: 'garmin' | 'coros';
  appUserId: string;
  codeVerifier: string;
  appRedirectUri: string;
  createdAt: number;
}

export interface WorkoutMapping {
  appUserId: string;
  localId: string;
  date: string;
  garminWorkoutId: string;
  scheduleId: string;
  updatedAt: string;
}

export interface CorosLink {
  appUserId: string;
  accessToken: string;
  refreshToken?: string;
  /** epoch ms */
  accessTokenExpiresAt: number;
  connectedAt: string;
}

/** OAuth client this server registered with COROS (dynamic client registration). */
export interface CorosClientReg {
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
  /** The MCP address tokens are issued for, from COROS's metadata. Missing in registrations made before it was stored. */
  resource?: string;
  authorizationEndpoint: string;
  tokenEndpoint: string;
}

export interface CorosMapping {
  appUserId: string;
  localId: string;
  /** yyyy-MM-dd */
  date: string;
  /** COROS id of the scheduled workout on that date. */
  idInPlan: string;
  updatedAt: string;
}

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const iso = (v: unknown) => (v instanceof Date ? v.toISOString() : String(v));
const corosBucket = (appUserId: string) => `coros:${appUserId}`;

export interface StoreOptions extends DatabaseOptions {
  /** Encrypts watch-platform tokens at rest. */
  encryptionKey?: string;
}

export class Store {
  private constructor(
    readonly sql: Sql,
    private sealer: Sealer,
  ) {}

  /** Opens the database and brings its schema up to date. With no options: an in-memory database. */
  static async open(opts: StoreOptions = {}): Promise<Store> {
    const sql = await openDatabase(opts);
    await migrate(sql);
    return new Store(sql, new Sealer(opts.encryptionKey));
  }

  close(): Promise<void> {
    return this.sql.close();
  }

  // ---------------------------------------------------------------------------
  // Users and sessions

  private user(r: any): AppUser {
    return {
      id: r.id,
      appleSub: r.apple_sub ?? undefined,
      email: r.email ?? undefined,
      name: r.name ?? undefined,
      username: r.username ?? undefined,
      coachId: r.coach_id ?? undefined,
      createdAt: iso(r.created_at),
    };
  }

  async createUser(u: { appleSub?: string; email?: string; name?: string } = {}, q: Queryable = this.sql): Promise<AppUser> {
    const { rows } = await q.query('INSERT INTO users (id, apple_sub, email, name) VALUES ($1, $2, $3, $4) RETURNING *', [
      randomUUID(),
      u.appleSub ?? null,
      u.email ?? null,
      u.name ?? null,
    ]);
    return this.user(rows[0]);
  }

  async getUser(id: string): Promise<AppUser | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM users WHERE id = $1', [id]);
    return rows[0] ? this.user(rows[0]) : undefined;
  }

  async findUserByAppleSub(sub: string): Promise<AppUser | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM users WHERE apple_sub = $1', [sub]);
    return rows[0] ? this.user(rows[0]) : undefined;
  }

  /** Attaches an Apple account to a user, and updates the email and name when Apple sends them. */
  async setApple(userId: string, a: { sub: string; email?: string; name?: string }, q: Queryable = this.sql) {
    await q.query('UPDATE users SET apple_sub = $2, email = COALESCE($3, email), name = COALESCE($4, name) WHERE id = $1', [
      userId,
      a.sub,
      a.email ?? null,
      a.name ?? null,
    ]);
  }

  async setAppleRefreshToken(userId: string, token: string) {
    await this.sql.query('UPDATE users SET apple_refresh = $2 WHERE id = $1', [userId, this.sealer.seal(token)]);
  }

  async getAppleRefreshToken(userId: string): Promise<string | undefined> {
    const { rows } = await this.sql.query('SELECT apple_refresh FROM users WHERE id = $1', [userId]);
    return this.sealer.open(rows[0]?.apple_refresh);
  }

  /** The password account for an email, with its password hash. */
  async findLogin(email: string): Promise<{ user: AppUser; passwordHash: string } | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM users WHERE lower(email) = lower($1) AND password_hash IS NOT NULL', [email]);
    return rows[0] ? { user: this.user(rows[0]), passwordHash: rows[0].password_hash } : undefined;
  }

  /** Makes a user a password account with this email (signing up, or upgrading a device account); with a username, a coach account. */
  async setLogin(userId: string, email: string, passwordHash: string, username?: string) {
    await this.sql.query('UPDATE users SET email = $2, password_hash = $3, username = COALESCE($4, username) WHERE id = $1', [
      userId,
      email,
      passwordHash,
      username ?? null,
    ]);
  }

  // ---------------------------------------------------------------------------
  // Coaches and their athletes

  async findCoach(username: string): Promise<AppUser | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM users WHERE lower(username) = lower($1)', [username]);
    return rows[0] ? this.user(rows[0]) : undefined;
  }

  async setCoach(userId: string, coachId: string | null) {
    await this.sql.query('UPDATE users SET coach_id = $2 WHERE id = $1', [userId, coachId]);
  }

  /** The athletes who named this coach, by name or email. */
  async listAthletes(coachId: string): Promise<AppUser[]> {
    const { rows } = await this.sql.query("SELECT * FROM users WHERE coach_id = $1 ORDER BY lower(coalesce(name, email, ''))", [coachId]);
    return rows.map((r) => this.user(r));
  }

  async hasLogin(userId: string): Promise<boolean> {
    return !!(await this.getPasswordHash(userId));
  }

  async getPasswordHash(userId: string): Promise<string | undefined> {
    const { rows } = await this.sql.query('SELECT password_hash FROM users WHERE id = $1', [userId]);
    return rows[0]?.password_hash ?? undefined;
  }

  // ---------------------------------------------------------------------------
  // The app's saved plan and progress (one JSON document per user)

  async getState(userId: string): Promise<{ data: unknown; updatedAt: string } | undefined> {
    const { rows } = await this.sql.query('SELECT data, updated_at FROM user_state WHERE user_id = $1', [userId]);
    return rows[0] ? { data: rows[0].data, updatedAt: iso(rows[0].updated_at) } : undefined;
  }

  /**
   * Saves the state. With base (the updatedAt the writer last saw, null when it saw none) it saves
   * only if nobody saved since, and otherwise returns what is stored. planOnly (a coach) changes
   * only planInput and keeps the rest of the athlete's state.
   */
  async putState(
    userId: string,
    data: Record<string, unknown>,
    opts: { base?: string | null; planOnly?: boolean } = {},
  ): Promise<{ updatedAt: string } | { conflict: { data: unknown; updatedAt: string | null } }> {
    return this.sql.tx(async (q) => {
      const { rows } = await q.query('SELECT data, updated_at FROM user_state WHERE user_id = $1 FOR UPDATE', [userId]);
      const current = { data: rows[0]?.data ?? null, updatedAt: rows[0] ? iso(rows[0].updated_at) : null };
      if (opts.base !== undefined && opts.base !== current.updatedAt) return { conflict: current };
      const next = opts.planOnly ? { ...(current.data ?? {}), planInput: data.planInput } : data;
      // updatedAt is compared to the millisecond, so every save moves it on by at least one.
      const saved = await q.query(
        `INSERT INTO user_state (user_id, data, updated_at) VALUES ($1, $2::jsonb, now())
         ON CONFLICT (user_id) DO UPDATE SET data = EXCLUDED.data,
           updated_at = GREATEST(now(), user_state.updated_at + interval '1 millisecond') RETURNING updated_at`,
        [userId, JSON.stringify(next)],
      );
      return { updatedAt: iso(saved.rows[0].updated_at) };
    });
  }

  /** Starts a session and returns its bearer token. Only a hash of the token is stored. */
  async createSession(userId: string, q: Queryable = this.sql): Promise<string> {
    const token = randomBytes(32).toString('hex');
    await q.query('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2)', [sha256(token), userId]);
    return token;
  }

  /** Imports a session from an older store (the token itself is not known, only its hash). */
  async importSessionHash(userId: string, tokenHash: string) {
    await this.sql.query('INSERT INTO sessions (token_hash, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING', [tokenHash, userId]);
  }

  async findUserBySession(token: string): Promise<AppUser | undefined> {
    const { rows } = await this.sql.query(
      `UPDATE sessions s SET last_used_at = now() FROM users u
       WHERE s.token_hash = $1 AND u.id = s.user_id RETURNING u.*`,
      [sha256(token)],
    );
    return rows[0] ? this.user(rows[0]) : undefined;
  }

  async deleteSession(token: string) {
    await this.sql.query('DELETE FROM sessions WHERE token_hash = $1', [sha256(token)]);
  }

  /** Signs a user out everywhere but this session (after a password change). */
  async deleteOtherSessions(userId: string, keepToken: string) {
    await this.sql.query('DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2', [userId, sha256(keepToken)]);
  }

  /** Deletes a user with everything stored for them: sessions, links, workout ids and activities. */
  async deleteUser(userId: string) {
    await this.sql.tx(async (q) => {
      const { rows } = await q.query('SELECT garmin_user_id FROM garmin_links WHERE user_id = $1', [userId]);
      const buckets = [corosBucket(userId), ...rows.map((r) => r.garmin_user_id as string)];
      await q.query('DELETE FROM activities WHERE bucket = ANY($1::text[])', [buckets]);
      await q.query('DELETE FROM users WHERE id = $1', [userId]);
    });
  }

  /**
   * Moves what a device account had (watch links, pushed workouts, COROS activities) to the
   * signed-in Apple account, where that account doesn't have its own, then deletes the device account.
   */
  async mergeUser(fromId: string, intoId: string) {
    await this.sql.tx(async (q) => {
      for (const table of ['garmin_links', 'coros_links']) {
        await q.query(`UPDATE ${table} SET user_id = $2 WHERE user_id = $1 AND NOT EXISTS (SELECT 1 FROM ${table} WHERE user_id = $2)`, [fromId, intoId]);
      }
      for (const table of ['garmin_workouts', 'coros_workouts']) {
        await q.query(
          `UPDATE ${table} t SET user_id = $2 WHERE user_id = $1
           AND NOT EXISTS (SELECT 1 FROM ${table} WHERE user_id = $2 AND local_id = t.local_id)`,
          [fromId, intoId],
        );
      }
      await q.query(
        `UPDATE activities a SET bucket = $2 WHERE bucket = $1
         AND NOT EXISTS (SELECT 1 FROM activities WHERE bucket = $2 AND id = a.id)`,
        [corosBucket(fromId), corosBucket(intoId)],
      );
      await q.query('DELETE FROM activities WHERE bucket = $1', [corosBucket(fromId)]);
      await q.query('DELETE FROM users WHERE id = $1', [fromId]);
    });
  }

  // ---------------------------------------------------------------------------
  // Sign in with Apple nonces (one use, short-lived)

  async putNonce(nonce: string, expiresAt: number) {
    await this.sql.query('DELETE FROM apple_nonces WHERE expires_at < $1', [Date.now() - 3600_000]);
    await this.sql.query('INSERT INTO apple_nonces (nonce, expires_at) VALUES ($1, $2)', [nonce, expiresAt]);
  }

  /** Removes the nonce and says whether it existed and had not expired. */
  async takeNonce(nonce: string, now: number): Promise<boolean> {
    const { rows } = await this.sql.query('DELETE FROM apple_nonces WHERE nonce = $1 RETURNING expires_at', [nonce]);
    return !!rows[0] && Number(rows[0].expires_at) >= now;
  }

  // ---------------------------------------------------------------------------
  // Garmin links

  private garminLink(r: any): GarminLink {
    return {
      appUserId: r.user_id,
      garminUserId: r.garmin_user_id,
      accessToken: this.sealer.open(r.access_token),
      refreshToken: this.sealer.open(r.refresh_token),
      accessTokenExpiresAt: Number(r.access_expires_at),
      refreshTokenExpiresAt: Number(r.refresh_expires_at),
      permissions: r.permissions ?? [],
      connectedAt: iso(r.connected_at),
    };
  }

  async getLink(appUserId: string): Promise<GarminLink | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM garmin_links WHERE user_id = $1', [appUserId]);
    return rows[0] ? this.garminLink(rows[0]) : undefined;
  }

  async findLinkByGarminUser(garminUserId: string): Promise<GarminLink | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM garmin_links WHERE garmin_user_id = $1', [garminUserId]);
    return rows[0] ? this.garminLink(rows[0]) : undefined;
  }

  async putLink(link: GarminLink) {
    await this.sql.tx(async (q) => {
      // A Garmin account can only be linked to one app user at a time.
      await q.query('DELETE FROM garmin_links WHERE garmin_user_id = $1 AND user_id <> $2', [link.garminUserId, link.appUserId]);
      await q.query(
        `INSERT INTO garmin_links (user_id, garmin_user_id, access_token, refresh_token, access_expires_at, refresh_expires_at, permissions, connected_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         ON CONFLICT (user_id) DO UPDATE SET garmin_user_id = EXCLUDED.garmin_user_id, access_token = EXCLUDED.access_token,
           refresh_token = EXCLUDED.refresh_token, access_expires_at = EXCLUDED.access_expires_at,
           refresh_expires_at = EXCLUDED.refresh_expires_at, permissions = EXCLUDED.permissions, connected_at = EXCLUDED.connected_at`,
        [
          link.appUserId,
          link.garminUserId,
          this.sealer.seal(link.accessToken),
          this.sealer.seal(link.refreshToken),
          link.accessTokenExpiresAt,
          link.refreshTokenExpiresAt,
          JSON.stringify(link.permissions),
          link.connectedAt,
        ],
      );
    });
  }

  async deleteLink(appUserId: string) {
    await this.sql.query('DELETE FROM garmin_links WHERE user_id = $1', [appUserId]);
  }

  // ---------------------------------------------------------------------------
  // OAuth state

  async putPending(p: PendingAuth) {
    await this.sql.query('DELETE FROM oauth_pending WHERE created_at < $1', [p.createdAt - 15 * 60_000]);
    await this.sql.query(
      'INSERT INTO oauth_pending (state, provider, user_id, code_verifier, app_redirect_uri, created_at) VALUES ($1, $2, $3, $4, $5, $6)',
      [p.state, p.provider ?? 'garmin', p.appUserId, p.codeVerifier, p.appRedirectUri, p.createdAt],
    );
  }

  async takePending(state: string): Promise<PendingAuth | undefined> {
    const { rows } = await this.sql.query('DELETE FROM oauth_pending WHERE state = $1 RETURNING *', [state]);
    const r = rows[0];
    return r
      ? { state: r.state, provider: r.provider, appUserId: r.user_id, codeVerifier: r.code_verifier, appRedirectUri: r.app_redirect_uri, createdAt: Number(r.created_at) }
      : undefined;
  }

  // ---------------------------------------------------------------------------
  // Workouts pushed to Garmin

  async getWorkout(appUserId: string, localId: string): Promise<WorkoutMapping | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM garmin_workouts WHERE user_id = $1 AND local_id = $2', [appUserId, localId]);
    const r = rows[0];
    return r
      ? { appUserId: r.user_id, localId: r.local_id, date: r.date, garminWorkoutId: r.garmin_workout_id, scheduleId: r.schedule_id, updatedAt: iso(r.updated_at) }
      : undefined;
  }

  async putWorkout(m: WorkoutMapping) {
    await this.sql.query(
      `INSERT INTO garmin_workouts (user_id, local_id, date, garmin_workout_id, schedule_id, updated_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (user_id, local_id) DO UPDATE SET date = EXCLUDED.date, garmin_workout_id = EXCLUDED.garmin_workout_id,
         schedule_id = EXCLUDED.schedule_id, updated_at = EXCLUDED.updated_at`,
      [m.appUserId, m.localId, m.date, m.garminWorkoutId, m.scheduleId, m.updatedAt],
    );
  }

  async deleteWorkout(appUserId: string, localId: string) {
    await this.sql.query('DELETE FROM garmin_workouts WHERE user_id = $1 AND local_id = $2', [appUserId, localId]);
  }

  async deleteWorkoutsForUser(appUserId: string) {
    await this.sql.query('DELETE FROM garmin_workouts WHERE user_id = $1', [appUserId]);
  }

  // ---------------------------------------------------------------------------
  // COROS

  private corosLink(r: any): CorosLink {
    return {
      appUserId: r.user_id,
      accessToken: this.sealer.open(r.access_token),
      refreshToken: this.sealer.open(r.refresh_token),
      accessTokenExpiresAt: Number(r.access_expires_at),
      connectedAt: iso(r.connected_at),
    };
  }

  async getCorosLink(appUserId: string): Promise<CorosLink | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM coros_links WHERE user_id = $1', [appUserId]);
    return rows[0] ? this.corosLink(rows[0]) : undefined;
  }

  async allCorosLinks(): Promise<CorosLink[]> {
    const { rows } = await this.sql.query('SELECT * FROM coros_links ORDER BY connected_at');
    return rows.map((r) => this.corosLink(r));
  }

  async putCorosLink(link: CorosLink) {
    await this.sql.query(
      `INSERT INTO coros_links (user_id, access_token, refresh_token, access_expires_at, connected_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id) DO UPDATE SET access_token = EXCLUDED.access_token, refresh_token = EXCLUDED.refresh_token,
         access_expires_at = EXCLUDED.access_expires_at, connected_at = EXCLUDED.connected_at`,
      [link.appUserId, this.sealer.seal(link.accessToken), this.sealer.seal(link.refreshToken) ?? null, link.accessTokenExpiresAt, link.connectedAt],
    );
  }

  async deleteCorosLink(appUserId: string) {
    await this.sql.tx(async (q) => {
      await q.query('DELETE FROM coros_links WHERE user_id = $1', [appUserId]);
      await q.query('DELETE FROM coros_workouts WHERE user_id = $1', [appUserId]);
    });
  }

  async getCorosClient(): Promise<CorosClientReg | undefined> {
    const { rows } = await this.sql.query('SELECT data FROM coros_client WHERE id = 1');
    if (!rows[0]) return undefined;
    const c = rows[0].data as CorosClientReg;
    return { ...c, clientSecret: this.sealer.open(c.clientSecret) };
  }

  async putCorosClient(c: CorosClientReg) {
    const data = JSON.stringify({ ...c, clientSecret: this.sealer.seal(c.clientSecret) });
    await this.sql.query('INSERT INTO coros_client (id, data) VALUES (1, $1::jsonb) ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data', [data]);
  }

  async getCorosWorkout(appUserId: string, localId: string): Promise<CorosMapping | undefined> {
    const { rows } = await this.sql.query('SELECT * FROM coros_workouts WHERE user_id = $1 AND local_id = $2', [appUserId, localId]);
    const r = rows[0];
    return r ? { appUserId: r.user_id, localId: r.local_id, date: r.date, idInPlan: r.id_in_plan, updatedAt: iso(r.updated_at) } : undefined;
  }

  async putCorosWorkout(m: CorosMapping) {
    await this.sql.query(
      `INSERT INTO coros_workouts (user_id, local_id, date, id_in_plan, updated_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, local_id) DO UPDATE SET date = EXCLUDED.date, id_in_plan = EXCLUDED.id_in_plan, updated_at = EXCLUDED.updated_at`,
      [m.appUserId, m.localId, m.date, m.idInPlan, m.updatedAt],
    );
  }

  async deleteCorosWorkout(appUserId: string, localId: string) {
    await this.sql.query('DELETE FROM coros_workouts WHERE user_id = $1 AND local_id = $2', [appUserId, localId]);
  }

  // ---------------------------------------------------------------------------
  // Activities received from the watch platforms

  async getActivity(bucket: string, id: string): Promise<CompletedActivity | undefined> {
    const { rows } = await this.sql.query('SELECT data FROM activities WHERE bucket = $1 AND id = $2', [bucket, id]);
    return rows[0]?.data;
  }

  /**
   * Stores an activity. With merge, fields of a later message (e.g. activity details after the
   * summary) are added to what is stored, and laps are kept when the new message has none.
   */
  async upsertActivity(bucket: string, a: CompletedActivity, merge = true) {
    await this.sql.query(
      `INSERT INTO activities (bucket, id, date, start_time, data) VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (bucket, id) DO UPDATE SET date = EXCLUDED.date, start_time = EXCLUDED.start_time,
         data = CASE WHEN $6 THEN activities.data || EXCLUDED.data ELSE EXCLUDED.data END`,
      [bucket, a.id, a.date, a.startTime, JSON.stringify(a), merge],
    );
  }

  async listActivities(bucket: string, since: string): Promise<CompletedActivity[]> {
    const { rows } = await this.sql.query('SELECT data FROM activities WHERE bucket = $1 AND date >= $2 ORDER BY start_time', [bucket, since]);
    return rows.map((r) => r.data as CompletedActivity);
  }
}

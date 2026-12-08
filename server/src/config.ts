// All Garmin URLs are configurable so they can be corrected against the
// Garmin Connect Developer Program specs (OAuth2 PKCE, Training API V2,
// Activity API) without code changes.

export interface Config {
  port: number;
  /** Public HTTPS base URL of this server, e.g. https://runplan.example.com */
  publicBaseUrl: string;
  database: {
    /** postgres://… When unset, an embedded Postgres (PGlite) keeps its files in dataDir. */
    url?: string;
    dataDir: string;
    /** Encrypts Garmin, COROS and Apple tokens at rest (AES-256-GCM). */
    encryptionKey?: string;
  };
  apple: {
    /** Accepted "aud" values: the app's bundle id, plus host.exp.Exponent for Expo Go. */
    audiences: string[];
    issuer: string;
    jwksUrl: string;
    tokenUrl: string;
    revokeUrl: string;
    /** Optional: with these, the server keeps an Apple refresh token so it can revoke Sign in with Apple when an account is deleted. */
    teamId?: string;
    keyId?: string;
    privateKey?: string;
  };
  /** Allows POST /v1/auth/dev (sign in without Apple) for local development. Never in production. */
  devLogin: boolean;
  /** Web origins allowed to call the API (the iPhone app needs none). With DEV_LOGIN, localhost is allowed too. */
  corsOrigins: string[];
  garmin: {
    clientId: string;
    clientSecret: string;
    authorizeUrl: string;
    tokenUrl: string;
    apiBase: string;
    /** Optional shared secret expected as ?token=… on webhook URLs. */
    webhookToken?: string;
    /** Name shown as the workout provider in Garmin Connect. */
    providerName: string;
  };
  coros: {
    /** COROS MCP endpoint (regional: mcp / mcpeu / mcpus / mcpcn .coros.com). */
    mcpUrl: string;
    /** Optional fixed OAuth client (e.g. Partner API credentials). Otherwise registered dynamically. */
    clientId?: string;
    clientSecret?: string;
    /** Optional overrides; otherwise discovered from the MCP endpoint. */
    authorizeUrl?: string;
    tokenUrl?: string;
    /** Date format COROS expects for scheduling. */
    dateFormat: 'yyyyMMdd' | 'yyyy-MM-dd';
  };
  /** URL schemes the app may ask to be redirected to after the watch consent screen. */
  allowedAppSchemes: string[];
}

export const GARMIN_PATHS = {
  userId: '/wellness-api/rest/user/id',
  permissions: '/wellness-api/rest/user/permissions',
  registration: '/wellness-api/rest/user/registration',
  workoutCreate: process.env.GARMIN_WORKOUT_CREATE_PATH ?? '/workoutportal/workout/v2',
  workout: (id: string | number) => `${process.env.GARMIN_WORKOUT_PATH ?? '/training-api/workout/v2'}/${id}`,
  schedule: process.env.GARMIN_SCHEDULE_PATH ?? '/training-api/schedule',
  scheduleItem: (id: string | number) => `${process.env.GARMIN_SCHEDULE_PATH ?? '/training-api/schedule'}/${id}`,
};

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const port = Number(env.PORT ?? 8787);
  return {
    port,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${port}`).replace(/\/+$/, ''),
    database: {
      url: env.DATABASE_URL || undefined,
      dataDir: env.DATA_DIR ?? './data/pg',
      encryptionKey: env.TOKEN_ENCRYPTION_KEY || undefined,
    },
    apple: {
      audiences: (env.APPLE_AUDIENCES ?? 'com.example.runplan,host.exp.Exponent').split(',').map((s) => s.trim()).filter(Boolean),
      issuer: 'https://appleid.apple.com',
      jwksUrl: env.APPLE_JWKS_URL ?? 'https://appleid.apple.com/auth/keys',
      tokenUrl: env.APPLE_TOKEN_URL ?? 'https://appleid.apple.com/auth/token',
      revokeUrl: env.APPLE_REVOKE_URL ?? 'https://appleid.apple.com/auth/revoke',
      teamId: env.APPLE_TEAM_ID || undefined,
      keyId: env.APPLE_KEY_ID || undefined,
      privateKey: env.APPLE_PRIVATE_KEY ? env.APPLE_PRIVATE_KEY.replace(/\\n/g, '\n') : undefined,
    },
    devLogin: env.DEV_LOGIN === '1',
    corsOrigins: (env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    garmin: {
      clientId: env.GARMIN_CLIENT_ID ?? '',
      clientSecret: env.GARMIN_CLIENT_SECRET ?? '',
      authorizeUrl: env.GARMIN_AUTHORIZE_URL ?? 'https://connect.garmin.com/oauth2Confirm',
      tokenUrl: env.GARMIN_TOKEN_URL ?? 'https://connectapi.garmin.com/di-oauth2-service/oauth/token',
      apiBase: (env.GARMIN_API_BASE ?? 'https://apis.garmin.com').replace(/\/+$/, ''),
      webhookToken: env.GARMIN_WEBHOOK_TOKEN || undefined,
      providerName: env.GARMIN_PROVIDER_NAME ?? 'RunPlan',
    },
    coros: {
      mcpUrl: (env.COROS_MCP_URL ?? 'https://mcp.coros.com/mcp').replace(/\/+$/, ''),
      clientId: env.COROS_CLIENT_ID || undefined,
      clientSecret: env.COROS_CLIENT_SECRET || undefined,
      authorizeUrl: env.COROS_AUTHORIZE_URL || undefined,
      tokenUrl: env.COROS_TOKEN_URL || undefined,
      dateFormat: env.COROS_DATE_FORMAT === 'yyyy-MM-dd' ? 'yyyy-MM-dd' : 'yyyyMMdd',
    },
    allowedAppSchemes: (env.ALLOWED_APP_SCHEMES ?? 'runplan,exp,exps').split(',').map((s) => s.trim()).filter(Boolean),
  };
}

import { createHash, randomBytes } from 'node:crypto';
import type { Config } from '../config.js';

// Garmin Connect Developer Program: OAuth 2.0 with PKCE (S256).
// The token exchange needs the client secret, which is why it happens here
// and not in the app.

export type FetchFn = typeof fetch;

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export function createPkce() {
  const codeVerifier = b64url(randomBytes(48)); // 64 chars, within the 43–128 allowed
  const codeChallenge = b64url(createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

export function randomState(): string {
  return b64url(randomBytes(24));
}

export function callbackUrl(cfg: Config): string {
  return `${cfg.publicBaseUrl}/garmin/oauth/callback`;
}

export function buildAuthorizeUrl(cfg: Config, state: string, codeChallenge: string): string {
  const u = new URL(cfg.garmin.authorizeUrl);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', cfg.garmin.clientId);
  u.searchParams.set('code_challenge', codeChallenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('redirect_uri', callbackUrl(cfg));
  u.searchParams.set('state', state);
  return u.toString();
}

export interface TokenSet {
  accessToken: string;
  refreshToken: string;
  accessTokenExpiresAt: number;
  refreshTokenExpiresAt: number;
}

interface TokenResponse {
  access_token: string;
  refresh_token: string;
  expires_in: number;
  refresh_token_expires_in?: number;
}

async function tokenRequest(cfg: Config, fetchFn: FetchFn, params: Record<string, string>, now: number): Promise<TokenSet> {
  const res = await fetchFn(cfg.garmin.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: new URLSearchParams({ client_id: cfg.garmin.clientId, client_secret: cfg.garmin.clientSecret, ...params }).toString(),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Garmin token endpoint returned ${res.status}: ${text.slice(0, 200)}`);
  }
  const body = (await res.json()) as TokenResponse;
  return {
    accessToken: body.access_token,
    refreshToken: body.refresh_token,
    // Garmin recommends refreshing at least 600 s before expiry.
    accessTokenExpiresAt: now + (body.expires_in - 600) * 1000,
    refreshTokenExpiresAt: now + (body.refresh_token_expires_in ?? 90 * 86400) * 1000,
  };
}

export function exchangeCode(cfg: Config, fetchFn: FetchFn, code: string, codeVerifier: string, now = Date.now()) {
  return tokenRequest(
    cfg,
    fetchFn,
    { grant_type: 'authorization_code', code, code_verifier: codeVerifier, redirect_uri: callbackUrl(cfg) },
    now,
  );
}

/** Each refresh returns a new refresh token; always store the latest one. */
export function refreshTokens(cfg: Config, fetchFn: FetchFn, refreshToken: string, now = Date.now()) {
  return tokenRequest(cfg, fetchFn, { grant_type: 'refresh_token', refresh_token: refreshToken }, now);
}

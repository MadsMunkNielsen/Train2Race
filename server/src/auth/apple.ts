import { createHash } from 'node:crypto';
import { createLocalJWKSet, errors, importPKCS8, jwtVerify, SignJWT } from 'jose';
import type { JSONWebKeySet } from 'jose';
import type { Config } from '../config.js';
import type { FetchFn } from '../garmin/oauth.js';

// Sign in with Apple, server side.
//
// The app signs in with Apple on the iPhone and sends the identity token (a JWT signed by
// Apple) to the server. The server checks it against Apple's public keys: issuer, audience
// (the app's bundle id), expiry, and the one-time nonce the server handed out. Apple's "sub"
// is the user's stable id.
//
// When APPLE_TEAM_ID, APPLE_KEY_ID and APPLE_PRIVATE_KEY are set, the server also trades the
// authorization code for an Apple refresh token, so that deleting the account can revoke
// Sign in with Apple, as App Store guideline 5.1.1(v) expects.

export interface AppleIdentity {
  sub: string;
  /** The bundle id the token was issued for. */
  aud: string;
  email?: string;
  emailVerified: boolean;
  isPrivateEmail: boolean;
  nonce?: string;
}

export class AppleTokenError extends Error {}

const JWKS_MAX_AGE_MS = 6 * 3600_000;
const EXPO_GO = 'host.exp.Exponent';

export const nonceMatches = (claim: string | undefined, nonce: string) =>
  !!claim && (claim === nonce || claim === createHash('sha256').update(nonce).digest('hex'));

const bool = (v: unknown) => v === true || v === 'true';

export class AppleAuth {
  private jwks?: { set: JSONWebKeySet; fetchedAt: number };

  constructor(
    private cfg: Config,
    private fetchFn: FetchFn,
    private now: () => number,
  ) {}

  private async keys(force: boolean): Promise<JSONWebKeySet> {
    if (!force && this.jwks && this.now() - this.jwks.fetchedAt < JWKS_MAX_AGE_MS) return this.jwks.set;
    const res = await this.fetchFn(this.cfg.apple.jwksUrl, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`Apple keys: HTTP ${res.status}`);
    const set = (await res.json()) as JSONWebKeySet;
    this.jwks = { set, fetchedAt: this.now() };
    return set;
  }

  /** Checks an identity token from the app. Throws AppleTokenError when it isn't valid. */
  async verify(identityToken: string): Promise<AppleIdentity> {
    const check = async (force: boolean) =>
      jwtVerify(identityToken, createLocalJWKSet(await this.keys(force)), {
        issuer: this.cfg.apple.issuer,
        audience: this.cfg.apple.audiences,
        algorithms: ['RS256'],
        currentDate: new Date(this.now()),
      });
    let payload;
    try {
      try {
        ({ payload } = await check(false));
      } catch (e) {
        // Apple rotates its keys: fetch them again once for a key id we haven't seen.
        if (!(e instanceof errors.JWKSNoMatchingKey)) throw e;
        ({ payload } = await check(true));
      }
    } catch (e) {
      if (e instanceof errors.JOSEError) throw new AppleTokenError(`Apple sign-in token is not valid (${e.code})`);
      throw e;
    }
    if (!payload.sub) throw new AppleTokenError('Apple sign-in token has no user id');
    return {
      sub: payload.sub,
      aud: Array.isArray(payload.aud) ? payload.aud[0] : String(payload.aud),
      email: typeof payload.email === 'string' ? payload.email : undefined,
      emailVerified: bool(payload.email_verified),
      isPrivateEmail: bool(payload.is_private_email),
      nonce: typeof payload.nonce === 'string' ? payload.nonce : undefined,
    };
  }

  /** Whether the server can keep refresh tokens and revoke them (needs the Apple key, and a real bundle id). */
  canRevoke(clientId: string): boolean {
    const a = this.cfg.apple;
    return !!(a.teamId && a.keyId && a.privateKey) && clientId !== EXPO_GO;
  }

  private async clientSecret(clientId: string): Promise<string> {
    const a = this.cfg.apple;
    const key = await importPKCS8(a.privateKey!, 'ES256');
    const iat = Math.floor(this.now() / 1000);
    return new SignJWT({})
      .setProtectedHeader({ alg: 'ES256', kid: a.keyId! })
      .setIssuer(a.teamId!)
      .setIssuedAt(iat)
      .setExpirationTime(iat + 300)
      .setAudience(this.cfg.apple.issuer)
      .setSubject(clientId)
      .sign(key);
  }

  private async post(url: string, clientId: string, fields: Record<string, string>): Promise<Response> {
    const body = new URLSearchParams({ client_id: clientId, client_secret: await this.clientSecret(clientId), ...fields });
    return this.fetchFn(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
      body: body.toString(),
    });
  }

  /** Trades the one-time authorization code from the app for an Apple refresh token. */
  async exchangeCode(code: string, clientId: string): Promise<string | undefined> {
    const res = await this.post(this.cfg.apple.tokenUrl, clientId, { code, grant_type: 'authorization_code' });
    if (!res.ok) throw new Error(`Apple token exchange: HTTP ${res.status}`);
    const body = (await res.json()) as { refresh_token?: string };
    return body.refresh_token;
  }

  /** Revokes Sign in with Apple for this app, as when the user deletes their account. */
  async revoke(refreshToken: string, clientId: string): Promise<void> {
    const res = await this.post(this.cfg.apple.revokeUrl, clientId, { token: refreshToken, token_type_hint: 'refresh_token' });
    if (!res.ok) throw new Error(`Apple revoke: HTTP ${res.status}`);
  }
}

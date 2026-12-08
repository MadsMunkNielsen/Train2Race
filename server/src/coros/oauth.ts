import type { Config } from '../config.js';
import type { FetchFn } from '../garmin/oauth.js';
import type { CorosClientReg, Store } from '../store.js';

// OAuth 2.0 for the COROS MCP endpoint, following the MCP authorization spec:
// protected-resource metadata -> authorization-server metadata -> dynamic
// client registration -> authorization code with PKCE (S256) and the
// `resource` parameter. Fixed credentials (COROS_CLIENT_ID / _SECRET, e.g. from
// the COROS Partner API) skip the registration step.

/** What COROS's own client asks for; without mcp.tools the token can't call any tool. */
const SCOPES = 'openid mcp.tools offline_access';

export function corosCallbackUrl(cfg: Config): string {
  return `${cfg.publicBaseUrl}/coros/oauth/callback`;
}

async function getJson(fetchFn: FetchFn, url: string): Promise<Record<string, unknown> | undefined> {
  try {
    const res = await fetchFn(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) return undefined;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** RFC 8414 / RFC 9728 well-known URL, inserted between host and path. */
function wellKnown(base: string, name: string): string {
  const u = new URL(base);
  const path = u.pathname.replace(/\/+$/, '');
  return `${u.origin}/.well-known/${name}${path}`;
}

async function discover(cfg: Config, fetchFn: FetchFn) {
  if (cfg.coros.authorizeUrl && cfg.coros.tokenUrl) {
    return { resource: cfg.coros.mcpUrl, authorizationEndpoint: cfg.coros.authorizeUrl, tokenEndpoint: cfg.coros.tokenUrl, registrationEndpoint: undefined };
  }
  const mcp = cfg.coros.mcpUrl;
  const prm =
    (await getJson(fetchFn, wellKnown(mcp, 'oauth-protected-resource'))) ??
    (await getJson(fetchFn, `${new URL(mcp).origin}/.well-known/oauth-protected-resource`));
  const servers = (prm?.authorization_servers as string[] | undefined) ?? [new URL(mcp).origin];
  const issuer = servers[0];
  const meta =
    (await getJson(fetchFn, wellKnown(issuer, 'oauth-authorization-server'))) ??
    (await getJson(fetchFn, wellKnown(issuer, 'openid-configuration')));
  if (!meta?.authorization_endpoint || !meta?.token_endpoint) {
    throw new Error('Could not discover the COROS sign-in endpoints. Set COROS_AUTHORIZE_URL and COROS_TOKEN_URL.');
  }
  return {
    // mcp.coros.com names its regional instance (e.g. mcpeu.coros.com/mcp) as the resource: tokens are for that address.
    resource: typeof prm?.resource === 'string' ? prm.resource : mcp,
    authorizationEndpoint: String(meta.authorization_endpoint),
    tokenEndpoint: String(meta.token_endpoint),
    registrationEndpoint: meta.registration_endpoint ? String(meta.registration_endpoint) : undefined,
  };
}

/** The OAuth client this server uses with COROS, registering it on first use. */
export async function corosClient(cfg: Config, store: Store, fetchFn: FetchFn): Promise<CorosClientReg> {
  const redirectUri = corosCallbackUrl(cfg);
  const cached = await store.getCorosClient();
  // Registrations from before `resource` was stored were made without the scopes: register again.
  if (cached?.resource && cached.redirectUri === redirectUri && (!cfg.coros.clientId || cached.clientId === cfg.coros.clientId)) {
    return cached;
  }
  const ep = await discover(cfg, fetchFn);
  let clientId = cfg.coros.clientId;
  let clientSecret = cfg.coros.clientSecret;
  if (!clientId) {
    if (!ep.registrationEndpoint) throw new Error('COROS offers no client registration. Set COROS_CLIENT_ID.');
    const res = await fetchFn(ep.registrationEndpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        client_name: cfg.garmin.providerName,
        redirect_uris: [redirectUri],
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        scope: SCOPES,
        token_endpoint_auth_method: 'none',
      }),
    });
    if (!res.ok) throw new Error(`COROS client registration failed (${res.status})`);
    const body = (await res.json()) as { client_id: string; client_secret?: string };
    clientId = body.client_id;
    clientSecret = body.client_secret;
  }
  const reg: CorosClientReg = {
    clientId,
    clientSecret,
    redirectUri,
    resource: ep.resource,
    authorizationEndpoint: ep.authorizationEndpoint,
    tokenEndpoint: ep.tokenEndpoint,
  };
  await store.putCorosClient(reg);
  return reg;
}

export function corosAuthorizeUrl(client: CorosClientReg, state: string, codeChallenge: string): string {
  const u = new URL(client.authorizationEndpoint);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('client_id', client.clientId);
  u.searchParams.set('redirect_uri', client.redirectUri);
  u.searchParams.set('code_challenge', codeChallenge);
  u.searchParams.set('code_challenge_method', 'S256');
  u.searchParams.set('state', state);
  u.searchParams.set('scope', SCOPES);
  u.searchParams.set('resource', client.resource!);
  return u.toString();
}

export interface CorosTokens {
  accessToken: string;
  refreshToken?: string;
  accessTokenExpiresAt: number;
}

async function tokenRequest(
  client: CorosClientReg,
  fetchFn: FetchFn,
  params: Record<string, string>,
  now: number,
): Promise<CorosTokens> {
  const body = new URLSearchParams({ client_id: client.clientId, ...params });
  if (client.clientSecret) body.set('client_secret', client.clientSecret);
  const res = await fetchFn(client.tokenEndpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`COROS token endpoint returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const t = (await res.json()) as { access_token: string; refresh_token?: string; expires_in?: number };
  return {
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    accessTokenExpiresAt: now + Math.max(60, (t.expires_in ?? 3600) - 60) * 1000,
  };
}

export function corosExchangeCode(client: CorosClientReg, fetchFn: FetchFn, code: string, verifier: string, now: number) {
  return tokenRequest(client, fetchFn, { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: client.redirectUri }, now);
}

export function corosRefresh(client: CorosClientReg, fetchFn: FetchFn, refreshToken: string, now: number) {
  return tokenRequest(client, fetchFn, { grant_type: 'refresh_token', refresh_token: refreshToken }, now);
}

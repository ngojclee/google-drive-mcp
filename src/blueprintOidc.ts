import { createHash, createPublicKey, randomBytes, timingSafeEqual, verify as cryptoVerify } from 'node:crypto';
import type { EncryptedEnvelope, MasterKeyRing } from './blueprintCrypto.js';
import { isBlankOrMaskedSecret, isEncryptedEnvelope, validateOutboundHttpUrl } from './blueprintCrypto.js';

export interface StoredOidcOverride {
  active: boolean;
  enabled: boolean;
  issuer_url: string;
  client_id: string;
  client_secret_enc?: EncryptedEnvelope | null;
  redirect_uri: string;
  scopes: string;
  allowed_users: string[];
  allowed_groups: string[];
  session_idle_ttl_secs: number;
  session_max_ttl_secs: number;
  updated_at?: string;
}

export interface EffectiveOidcConfig {
  source: 'runtime' | 'env' | 'default';
  enabled: boolean;
  issuerUrl: string;
  clientId: string;
  clientSecret: string;
  clientSecretConfigured: boolean;
  redirectUri: string;
  scopes: string;
  allowedUsers: string[];
  allowedGroups: string[];
  sessionIdleTtlSecs: number;
  sessionMaxTtlSecs: number;
}

export interface OidcPublicView {
  source: 'runtime' | 'env' | 'default';
  enabled: boolean;
  active: boolean;
  issuer_url: string;
  client_id: string;
  client_secret_configured: boolean;
  client_secret_masked: string;
  redirect_uri: string;
  scopes: string;
  allowed_users: string[];
  allowed_groups: string[];
  session_idle_ttl_secs: number;
  session_max_ttl_secs: number;
}

interface OidcDiscoveryDoc {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  code_challenge_methods_supported?: string[];
  fetchedAt: number;
}

interface JwksCacheEntry {
  keys: Array<Record<string, unknown>>;
  fetchedAt: number;
}

function parseCsvList(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((v) => String(v ?? '').trim())
      .filter(Boolean);
  }
  if (typeof raw === 'string') {
    return raw
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
  }
  return [];
}

function parseBoolEnv(val: string | undefined): boolean | undefined {
  if (val === undefined) return undefined;
  const v = val.trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return undefined;
}

function clampTtl(val: unknown, fallback: number, min: number, max: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function defaultStoredOidcOverride(): StoredOidcOverride {
  return {
    active: false,
    enabled: false,
    issuer_url: '',
    client_id: '',
    client_secret_enc: null,
    redirect_uri: '',
    scopes: 'openid profile email',
    allowed_users: [],
    allowed_groups: [],
    session_idle_ttl_secs: 43200,
    session_max_ttl_secs: 604800,
  };
}

export class OidcRuntimeManager {
  private discoveryCache = new Map<string, OidcDiscoveryDoc>();
  private jwksCache = new Map<string, JwksCacheEntry>();

  clearCaches(): void {
    this.discoveryCache.clear();
    this.jwksCache.clear();
  }

  resolveEffective(
    override: StoredOidcOverride | undefined,
    ring: MasterKeyRing,
    publicBaseOverride?: string,
  ): EffectiveOidcConfig {
    const envIssuer = (process.env.OIDC_ISSUER_URL || process.env.OIDC_ISSUER || '').trim().replace(/\/+$/, '');
    const envClientId = (process.env.OIDC_CLIENT_ID || 'google-drive-mcp').trim();
    const envClientSecret = (process.env.OIDC_CLIENT_SECRET || '').trim();
    const publicBase = (publicBaseOverride || process.env.PUBLIC_BASE_URL || 'https://google-mcp.lengoc.me')
      .trim()
      .replace(/\/+$/, '');
    const envRedirectUri = (process.env.OIDC_REDIRECT_URI || `${publicBase}/api/auth/oidc/callback`).trim();
    const envScopes = (process.env.OIDC_SCOPES || 'openid profile email').trim();
    const envAllowedUsers = parseCsvList(process.env.OIDC_ALLOWED_USERS);
    const envAllowedGroups = [
      ...new Set([
        ...parseCsvList(process.env.OIDC_ALLOWED_GROUPS),
        ...parseCsvList(process.env.OIDC_ALLOWED_ROLES),
        ...parseCsvList(process.env.OIDC_ADMIN_GROUP),
      ]),
    ];
    const envIdleTtl = clampTtl(process.env.SESSION_IDLE_TTL_SECONDS, 43200, 60, 31536000);
    const envMaxTtl = clampTtl(process.env.SESSION_MAX_TTL_SECONDS, 604800, 300, 31536000);

    const explicitEnvEnabled = parseBoolEnv(process.env.OIDC_ENABLED);
    const envEnabled =
      explicitEnvEnabled !== undefined
        ? explicitEnvEnabled && Boolean(envIssuer && envClientId)
        : Boolean(envIssuer && envClientId && envClientSecret);

    if (override?.active) {
      let runtimeSecret = '';
      if (isEncryptedEnvelope(override.client_secret_enc)) {
        try {
          runtimeSecret = ring.open('oidc.client_secret', override.client_secret_enc);
        } catch {
          runtimeSecret = '';
        }
      } else if (envClientSecret) {
        runtimeSecret = envClientSecret;
      }
      const issuerUrl = override.issuer_url.trim().replace(/\/+$/, '');
      const clientId = (override.client_id || envClientId || 'google-drive-mcp').trim();
      const redirectUri = (override.redirect_uri || envRedirectUri).trim();
      const scopes = (override.scopes || envScopes || 'openid profile email').trim();
      const enabled = Boolean(override.enabled && issuerUrl && clientId);
      return {
        source: 'runtime',
        enabled,
        issuerUrl,
        clientId,
        clientSecret: runtimeSecret,
        clientSecretConfigured: Boolean(runtimeSecret),
        redirectUri,
        scopes,
        allowedUsers: override.allowed_users,
        allowedGroups: override.allowed_groups,
        sessionIdleTtlSecs: clampTtl(override.session_idle_ttl_secs, envIdleTtl, 60, 31536000),
        sessionMaxTtlSecs: clampTtl(override.session_max_ttl_secs, envMaxTtl, 300, 31536000),
      };
    }

    const hasEnvSeed = Boolean(
      process.env.OIDC_ISSUER_URL ||
        process.env.OIDC_ISSUER ||
        process.env.OIDC_CLIENT_ID ||
        process.env.OIDC_CLIENT_SECRET ||
        process.env.OIDC_ENABLED,
    );

    return {
      source: hasEnvSeed ? 'env' : 'default',
      enabled: envEnabled,
      issuerUrl: envIssuer,
      clientId: envClientId,
      clientSecret: envClientSecret,
      clientSecretConfigured: Boolean(envClientSecret),
      redirectUri: envRedirectUri,
      scopes: envScopes,
      allowedUsers: envAllowedUsers,
      allowedGroups: envAllowedGroups,
      sessionIdleTtlSecs: envIdleTtl,
      sessionMaxTtlSecs: envMaxTtl,
    };
  }

  toPublicView(eff: EffectiveOidcConfig): OidcPublicView {
    return {
      source: eff.source,
      enabled: eff.enabled,
      active: Boolean(eff.enabled && eff.issuerUrl && eff.clientId),
      issuer_url: eff.issuerUrl,
      client_id: eff.clientId,
      client_secret_configured: eff.clientSecretConfigured,
      client_secret_masked: eff.clientSecretConfigured ? '••••••••' : '',
      redirect_uri: eff.redirectUri,
      scopes: eff.scopes,
      allowed_users: eff.allowedUsers,
      allowed_groups: eff.allowedGroups,
      session_idle_ttl_secs: eff.sessionIdleTtlSecs,
      session_max_ttl_secs: eff.sessionMaxTtlSecs,
    };
  }

  buildUpdatedOverride(
    current: StoredOidcOverride | undefined,
    payload: Record<string, unknown>,
    ring: MasterKeyRing,
  ): StoredOidcOverride {
    const prev = current ?? defaultStoredOidcOverride();
    const enabled = payload.enabled !== undefined ? Boolean(payload.enabled) : prev.enabled;
    const rawIssuer =
      typeof payload.issuer_url === 'string'
        ? payload.issuer_url.trim()
        : typeof payload.issuer === 'string'
          ? payload.issuer.trim()
          : prev.issuer_url;
    const issuerClean = rawIssuer.replace(/\/+$/, '');
    if (issuerClean) {
      validateOutboundHttpUrl(issuerClean, { requireHttpsUnlessLoopback: true });
    }
    if (enabled && !issuerClean) {
      throw new Error('issuer_url is required when enabling Keycloak SSO');
    }

    const clientId = (
      typeof payload.client_id === 'string' ? payload.client_id.trim() : prev.client_id || 'google-drive-mcp'
    );
    if (enabled && !clientId) {
      throw new Error('client_id is required when enabling Keycloak SSO');
    }

    const redirectUri = (
      typeof payload.redirect_uri === 'string' ? payload.redirect_uri.trim() : prev.redirect_uri
    );
    if (redirectUri) {
      validateOutboundHttpUrl(redirectUri, { requireHttpsUnlessLoopback: true });
    }

    const allowedUsers =
      payload.allowed_users !== undefined ? parseCsvList(payload.allowed_users) : prev.allowed_users;
    const allowedGroups =
      payload.allowed_groups !== undefined ? parseCsvList(payload.allowed_groups) : prev.allowed_groups;

    if (allowedUsers.some((u) => u.includes('*')) || allowedGroups.some((g) => g.includes('*'))) {
      throw new Error('Wildcard (*) entries are not permitted in allowed_users or allowed_groups');
    }

    let secretEnc: EncryptedEnvelope | null = isEncryptedEnvelope(prev.client_secret_enc)
      ? prev.client_secret_enc
      : null;
    if (payload.clear_client_secret === true) {
      secretEnc = null;
    } else if (!isBlankOrMaskedSecret(payload.client_secret)) {
      secretEnc = ring.seal('oidc.client_secret', String(payload.client_secret).trim());
    } else if (!secretEnc && (process.env.OIDC_CLIENT_SECRET || '').trim()) {
      secretEnc = ring.seal('oidc.client_secret', (process.env.OIDC_CLIENT_SECRET || '').trim());
    }

    const idleSecs = clampTtl(
      payload.session_idle_ttl_secs ?? payload.session_idle_ttl,
      prev.session_idle_ttl_secs || 43200,
      60,
      31536000,
    );
    const maxSecs = clampTtl(
      payload.session_max_ttl_secs ?? payload.session_max_ttl,
      prev.session_max_ttl_secs || 604800,
      300,
      31536000,
    );
    if (maxSecs < idleSecs) {
      throw new Error('session_max_ttl_secs must be greater than or equal to session_idle_ttl_secs');
    }

    const scopes =
      typeof payload.scopes === 'string' && payload.scopes.trim()
        ? payload.scopes.trim()
        : prev.scopes || 'openid profile email';

    this.clearCaches();

    return {
      active: true,
      enabled,
      issuer_url: issuerClean,
      client_id: clientId,
      client_secret_enc: secretEnc,
      redirect_uri: redirectUri,
      scopes,
      allowed_users: allowedUsers,
      allowed_groups: allowedGroups,
      session_idle_ttl_secs: idleSecs,
      session_max_ttl_secs: maxSecs,
      updated_at: new Date().toISOString(),
    };
  }

  async discover(issuerUrl: string, forceRefresh = false): Promise<OidcDiscoveryDoc> {
    const cleanIssuer = issuerUrl.trim().replace(/\/+$/, '');
    const validated = validateOutboundHttpUrl(cleanIssuer, { requireHttpsUnlessLoopback: true });
    const now = Date.now();
    const cached = this.discoveryCache.get(cleanIssuer);
    if (!forceRefresh && cached && now - cached.fetchedAt < 300_000) {
      return cached;
    }

    const wellKnown = `${validated.href.replace(/\/+$/, '')}/.well-known/openid-configuration`;
    const res = await fetch(wellKnown, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`OIDC discovery returned HTTP ${res.status}`);
    }
    const doc = (await res.json()) as Record<string, unknown>;
    const authorization_endpoint = String(doc.authorization_endpoint || '').trim();
    const token_endpoint = String(doc.token_endpoint || '').trim();
    const jwks_uri = String(doc.jwks_uri || '').trim();
    const issuer = String(doc.issuer || cleanIssuer).trim().replace(/\/+$/, '');
    if (!authorization_endpoint || !token_endpoint || !jwks_uri) {
      throw new Error('Incomplete OIDC discovery metadata');
    }
    validateOutboundHttpUrl(authorization_endpoint, { requireHttpsUnlessLoopback: true });
    validateOutboundHttpUrl(token_endpoint, { requireHttpsUnlessLoopback: true });
    validateOutboundHttpUrl(jwks_uri, { requireHttpsUnlessLoopback: true });

    const entry: OidcDiscoveryDoc = {
      issuer,
      authorization_endpoint,
      token_endpoint,
      jwks_uri,
      code_challenge_methods_supported: Array.isArray(doc.code_challenge_methods_supported)
        ? doc.code_challenge_methods_supported.map(String)
        : undefined,
      fetchedAt: now,
    };
    this.discoveryCache.set(cleanIssuer, entry);
    return entry;
  }

  async probeDiscovery(issuerUrl: string): Promise<{
    ok: boolean;
    issuer: string;
    authorization_endpoint: string;
    token_endpoint: string;
    jwks_uri: string;
    pkce_s256: boolean;
    jwks_keys: number;
    latency_ms: number;
  }> {
    const t0 = Date.now();
    const doc = await this.discover(issuerUrl, true);
    const keys = await this.fetchJwks(doc.jwks_uri, true);
    const pkceSupported =
      !doc.code_challenge_methods_supported || doc.code_challenge_methods_supported.includes('S256');
    return {
      ok: true,
      issuer: doc.issuer,
      authorization_endpoint: doc.authorization_endpoint,
      token_endpoint: doc.token_endpoint,
      jwks_uri: doc.jwks_uri,
      pkce_s256: pkceSupported,
      jwks_keys: keys.length,
      latency_ms: Date.now() - t0,
    };
  }

  private async fetchJwks(jwksUri: string, forceRefresh = false): Promise<Array<Record<string, unknown>>> {
    const now = Date.now();
    const cached = this.jwksCache.get(jwksUri);
    if (!forceRefresh && cached && now - cached.fetchedAt < 300_000) {
      return cached.keys;
    }
    validateOutboundHttpUrl(jwksUri, { requireHttpsUnlessLoopback: true });
    const res = await fetch(jwksUri, {
      headers: { Accept: 'application/json' },
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      throw new Error(`JWKS endpoint returned HTTP ${res.status}`);
    }
    const body = (await res.json()) as { keys?: Array<Record<string, unknown>> };
    const keys = Array.isArray(body?.keys) ? body.keys : [];
    this.jwksCache.set(jwksUri, { keys, fetchedAt: now });
    return keys;
  }

  async beginLogin(
    eff: EffectiveOidcConfig,
    ring: MasterKeyRing,
    fallbackOrigin: string,
  ): Promise<{ redirectUrl: string; txCookieValue: string }> {
    if (!eff.enabled || !eff.issuerUrl || !eff.clientId) {
      throw new Error('oidc_disabled');
    }
    const doc = await this.discover(eff.issuerUrl);
    const state = randomBytes(18).toString('base64url');
    const nonce = randomBytes(18).toString('base64url');
    const codeVerifier = randomBytes(32).toString('base64url');
    const codeChallenge = createHash('sha256').update(codeVerifier, 'utf8').digest('base64url');

    const redirectUri = eff.redirectUri || `${fallbackOrigin}/api/auth/oidc/callback`;
    const txJson = JSON.stringify({
      state,
      nonce,
      codeVerifier,
      redirectUri,
      exp: Math.floor(Date.now() / 1000) + 300,
    });
    const txCookieValue = ring.sealOidcTx(txJson);

    const authUrl = new URL(doc.authorization_endpoint);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('client_id', eff.clientId);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', eff.scopes || 'openid profile email');
    authUrl.searchParams.set('state', state);
    authUrl.searchParams.set('nonce', nonce);
    authUrl.searchParams.set('code_challenge', codeChallenge);
    authUrl.searchParams.set('code_challenge_method', 'S256');

    return { redirectUrl: authUrl.toString(), txCookieValue };
  }

  async completeCallback(
    eff: EffectiveOidcConfig,
    ring: MasterKeyRing,
    code: string,
    stateParam: string,
    txCookieValue: string,
  ): Promise<{ sub: string; email: string; username: string; name: string; groups: string[] }> {
    if (!eff.enabled || !eff.issuerUrl || !eff.clientId) {
      throw new Error('oidc_disabled');
    }
    const opened = ring.openOidcTx(txCookieValue);
    if (!opened) {
      throw new Error('tx_invalid');
    }
    const tx = JSON.parse(opened) as {
      state: string;
      nonce: string;
      codeVerifier: string;
      redirectUri: string;
      exp: number;
    };
    const nowSec = Math.floor(Date.now() / 1000);
    if (!tx.exp || nowSec > tx.exp) {
      throw new Error('tx_expired');
    }
    const a = Buffer.from(stateParam, 'utf8');
    const b = Buffer.from(tx.state || '', 'utf8');
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw new Error('state_mismatch');
    }

    const doc = await this.discover(eff.issuerUrl);
    const form = new URLSearchParams();
    form.set('grant_type', 'authorization_code');
    form.set('code', code);
    form.set('redirect_uri', tx.redirectUri);
    form.set('client_id', eff.clientId);
    form.set('code_verifier', tx.codeVerifier);
    if (eff.clientSecret) {
      form.set('client_secret', eff.clientSecret);
    }

    const tokenRes = await fetch(doc.token_endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
    });
    if (!tokenRes.ok) {
      throw new Error('token_exchange');
    }
    const tokenBody = (await tokenRes.json()) as { id_token?: string };
    if (!tokenBody.id_token || typeof tokenBody.id_token !== 'string') {
      throw new Error('invalid_token');
    }

    const claims = await this.verifyIdToken(tokenBody.id_token, doc, eff, tx.nonce);
    const sub = String(claims.sub || '').trim();
    const email = String(claims.email || '').trim();
    const username = String(claims.preferred_username || email || sub).trim();
    const name = String(claims.name || username || email || sub).trim();

    const groupsSet = new Set<string>();
    const addClaimList = (val: unknown) => {
      if (Array.isArray(val)) {
        for (const item of val) {
          const s = String(item ?? '').trim().replace(/^\/+/, '');
          if (s) groupsSet.add(s);
        }
      }
    };
    addClaimList(claims.groups);
    addClaimList(claims.roles);
    const realmAccess = claims.realm_access as { roles?: unknown } | undefined;
    addClaimList(realmAccess?.roles);
    const resourceAccess = claims.resource_access as Record<string, { roles?: unknown }> | undefined;
    addClaimList(resourceAccess?.[eff.clientId]?.roles);
    const userGroups = [...groupsSet];

    const allowedUsersLower = new Set(eff.allowedUsers.map((u) => u.toLowerCase()));
    const allowedGroupsLower = new Set(eff.allowedGroups.map((g) => g.toLowerCase().replace(/^\/+/, '')));

    if (allowedUsersLower.size === 0 && allowedGroupsLower.size === 0) {
      throw new Error('not_allowed');
    }

    const userCandidates = [username, email, sub]
      .filter(Boolean)
      .map((s) => s.toLowerCase());
    const userMatched = userCandidates.some((c) => allowedUsersLower.has(c));
    const groupMatched = userGroups.some((g) => allowedGroupsLower.has(g.toLowerCase()));

    if (!userMatched && !groupMatched) {
      throw new Error('not_allowed');
    }

    return { sub, email, username, name, groups: userGroups };
  }

  private async verifyIdToken(
    jwt: string,
    doc: OidcDiscoveryDoc,
    eff: EffectiveOidcConfig,
    expectedNonce: string,
  ): Promise<Record<string, unknown>> {
    const parts = jwt.split('.');
    if (parts.length !== 3) {
      throw new Error('invalid_token');
    }
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8')) as {
      alg?: string;
      kid?: string;
    };
    const alg = String(header.alg || '');
    const algMap: Record<string, string> = {
      RS256: 'RSA-SHA256',
      RS384: 'RSA-SHA384',
      RS512: 'RSA-SHA512',
      ES256: 'SHA256',
      ES384: 'SHA384',
    };
    const nodeAlg = algMap[alg];
    if (!nodeAlg) {
      throw new Error('invalid_token');
    }

    let keys = await this.fetchJwks(doc.jwks_uri, false);
    let matching = keys.filter((k) => !header.kid || k.kid === header.kid);
    if (matching.length === 0) {
      keys = await this.fetchJwks(doc.jwks_uri, true);
      matching = keys.filter((k) => !header.kid || k.kid === header.kid);
    }
    if (matching.length === 0) {
      throw new Error('invalid_token');
    }

    const signingInput = Buffer.from(`${parts[0]}.${parts[1]}`, 'utf8');
    const sigBuf = Buffer.from(parts[2], 'base64url');
    let verified = false;
    for (const jwk of matching) {
      try {
        const pubKey = createPublicKey({ key: jwk as never, format: 'jwk' });
        const ok = alg.startsWith('ES')
          ? cryptoVerify(nodeAlg, signingInput, { key: pubKey, dsaEncoding: 'ieee-p1363' }, sigBuf)
          : cryptoVerify(nodeAlg, signingInput, pubKey, sigBuf);
        if (ok) {
          verified = true;
          break;
        }
      } catch {
        // try next key
      }
    }
    if (!verified) {
      throw new Error('invalid_token');
    }

    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as Record<string, unknown>;
    const iss = String(claims.iss || '').trim().replace(/\/+$/, '');
    const expectedIss = doc.issuer.replace(/\/+$/, '');
    if (!iss || (iss !== expectedIss && iss !== eff.issuerUrl.replace(/\/+$/, ''))) {
      throw new Error('invalid_token');
    }

    const aud = claims.aud;
    const audOk = Array.isArray(aud)
      ? aud.map(String).includes(eff.clientId)
      : String(aud || '') === eff.clientId;
    if (!audOk) {
      throw new Error('invalid_token');
    }
    if (claims.azp !== undefined && String(claims.azp) !== eff.clientId) {
      throw new Error('invalid_token');
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const exp = Number(claims.exp || 0);
    if (!exp || nowSec > exp + 60) {
      throw new Error('invalid_token');
    }

    const nonce = String(claims.nonce || '');
    const n1 = Buffer.from(nonce, 'utf8');
    const n2 = Buffer.from(expectedNonce, 'utf8');
    if (n1.length !== n2.length || !timingSafeEqual(n1, n2)) {
      throw new Error('nonce_mismatch');
    }

    return claims;
  }
}

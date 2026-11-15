import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { constants, existsSync } from 'node:fs';
import { copyFile, lstat, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import type { AuthSystem } from './auth.js';
import type { AddAccountResult } from './types.js';
import { SCOPE_ALIASES, USERINFO_SCOPES } from './auth/scopes.js';
import { ALIAS_PATTERN } from './auth/types.js';
import {
  adminAppJs,
  adminHtml,
  adminStyleCss,
  adminThemeJs,
  loginCss,
  loginHtml,
  loginJs,
} from './adminHtml.js';
import { ADMIN_ICON_SVG } from './adminIcon.js';
import { AdminKey } from './adminKey.js';
import { MasterKeyRing } from './blueprintCrypto.js';
import { OidcRuntimeManager } from './blueprintOidc.js';
import { BlueprintVault, resolveConfigDir, resolveVaultFilePath } from './blueprintVault.js';

interface Dependencies {
  getSystem: () => Promise<AuthSystem>;
  startConsent: (alias: string, scopes: readonly string[]) => Promise<AddAccountResult>;
}

export interface AdminRuntimeHandle {
  verifyMcpBearer: (rawToken: string) => boolean;
}

interface SessionClaims {
  v: 2;
  jti: string;
  sub: string;
  user: string;
  email?: string;
  auth: 'oidc' | 'break_glass';
  epoch: number;
  iat: number;
  last: number;
  maxExp: number;
}

const FORBIDDEN_QUERY_KEYS = new Set([
  'token',
  'key',
  'api_key',
  'apikey',
  'secret',
  'access_token',
  'management_key',
  'bearer',
  'client_secret',
]);

const STRICT_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function hasForbiddenQuerySecret(query: Record<string, unknown>): boolean {
  for (const rawKey of Object.keys(query)) {
    if (FORBIDDEN_QUERY_KEYS.has(rawKey.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function applySecurityHeaders(res: Response, includeNoStore = true): void {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', STRICT_CSP);
  if (includeNoStore) {
    res.setHeader('Cache-Control', 'no-store, private, max-age=0');
  }
}

export function validDesktopCredentials(value: unknown): boolean {
  if (!value || typeof value !== 'object') return false;
  const installed = (value as Record<string, unknown>).installed;
  if (!installed || typeof installed !== 'object') return false;
  const keys = installed as Record<string, unknown>;
  return (
    typeof keys.client_id === 'string' &&
    keys.client_id.endsWith('.apps.googleusercontent.com') &&
    typeof keys.client_secret === 'string' &&
    keys.client_secret.length > 0
  );
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq <= 0) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) {
      try {
        out[k] = decodeURIComponent(v);
      } catch {
        out[k] = v;
      }
    }
  }
  return out;
}

function isSecureRequest(req: Request): boolean {
  const explicit = (process.env.COOKIE_SECURE || '').trim().toLowerCase();
  if (explicit === 'true' || explicit === '1') return true;
  if (explicit === 'false' || explicit === '0') return false;
  if (req.secure) return true;
  const xfp = (req.headers['x-forwarded-proto'] as string | undefined)?.split(',')[0]?.trim().toLowerCase();
  return xfp === 'https';
}

function directHostAuthority(req: Request): string {
  // Intentionally read req.headers.host directly and NEVER X-Forwarded-Host so a spoofed
  // X-Forwarded-Host cannot bypass CSRF / Origin checks.
  const raw = typeof req.headers.host === 'string' ? req.headers.host : '';
  return raw.split(',')[0].trim().toLowerCase();
}

function isSameOriginMutation(req: Request, publicBaseUrl: string): boolean {
  const secFetch = (req.get('Sec-Fetch-Site') || '').trim().toLowerCase();
  if (secFetch === 'cross-site') {
    return false;
  }

  const allowedAuthorities = new Set<string>();
  const directHost = directHostAuthority(req);
  if (directHost) allowedAuthorities.add(directHost);
  if (publicBaseUrl) {
    try {
      allowedAuthorities.add(new URL(publicBaseUrl).host.toLowerCase());
    } catch {
      // ignore invalid publicBaseUrl
    }
  }

  const originHeader = req.get('Origin');
  if (originHeader !== undefined) {
    if (!originHeader || originHeader === 'null') return false;
    try {
      const parsed = new URL(originHeader);
      return allowedAuthorities.has(parsed.host.toLowerCase());
    } catch {
      return false;
    }
  }

  const refererHeader = req.get('Referer');
  if (refererHeader) {
    try {
      const parsed = new URL(refererHeader);
      return allowedAuthorities.has(parsed.host.toLowerCase());
    } catch {
      return false;
    }
  }

  return secFetch === 'same-origin' || req.get('X-Admin-Request') === '1';
}

function wrapAsync(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<void>,
): (req: Request, res: Response, next: NextFunction) => void {
  return (req, res, next) => {
    fn(req, res, next).catch(next);
  };
}

class SlidingRateLimiter {
  private readonly buckets = new Map<string, { count: number; until: number }>();

  constructor(
    private readonly maxCount: number,
    private readonly windowMs: number,
  ) {}

  allow(key: string): boolean {
    const now = Date.now();
    if (this.buckets.size > 2000) {
      for (const [k, v] of this.buckets) {
        if (v.until <= now) this.buckets.delete(k);
      }
    }
    const existing = this.buckets.get(key);
    if (!existing || existing.until <= now) {
      this.buckets.set(key, { count: 1, until: now + this.windowMs });
      return true;
    }
    if (existing.count >= this.maxCount) {
      return false;
    }
    existing.count += 1;
    return true;
  }
}

export function mountAdmin(app: Express, deps: Dependencies): AdminRuntimeHandle {
  const keyFile = process.env.MCP_ADMIN_KEY_FILE?.trim() || undefined;
  const legacyBootstrap = process.env.MCP_ADMIN_BOOTSTRAP_KEY?.trim() || undefined;
  const storePath = process.env.MCP_ADMIN_KEY_STORE?.trim() || undefined;
  if (keyFile && (legacyBootstrap || storePath)) {
    throw new Error('Choose legacy admin file OR runtime key store');
  }

  const configDir = resolveConfigDir();
  const vaultPath = resolveVaultFilePath(configDir);
  const ring = MasterKeyRing.fromEnvironment(configDir ?? undefined);
  const vault = new BlueprintVault(ring, vaultPath);
  const oidcManager = new OidcRuntimeManager();

  const defaultStorePath = '/config/admin-key.json';
  const useAdminKeyStore = Boolean(
    !keyFile &&
      (storePath ||
        (legacyBootstrap && legacyBootstrap.length >= 32) ||
        existsSync(defaultStorePath)),
  );
  const managed = useAdminKeyStore
    ? new AdminKey(storePath || defaultStorePath, legacyBootstrap || '')
    : undefined;

  const upstreamKey = async (): Promise<string | undefined> =>
    process.env.MCP_HTTP_BEARER_TOKEN_FILE
      ? (await readFile(process.env.MCP_HTTP_BEARER_TOKEN_FILE, 'utf8')).trim()
      : process.env.MCP_HTTP_BEARER_TOKEN;

  const revokedJtis = new Set<string>();
  const loginLimiter = new SlidingRateLimiter(8, 300_000);
  const copyLimiter = new SlidingRateLimiter(15, 300_000);
  const rotateLimiter = new SlidingRateLimiter(10, 300_000);

  let pending: { state: string; alias: string; callbackPort?: number } | undefined;
  let active: AddAccountResult | undefined;
  let writing = false;

  const getDirectEnvBreakGlassKey = (): string =>
    (
      process.env.MANAGEMENT_KEY ||
      process.env.LNC_MANAGEMENT_KEY ||
      process.env.MCP_ADMIN_BOOTSTRAP_KEY ||
      ''
    ).trim();

  const isBreakGlassConfigured = (): boolean =>
    Boolean(vault.hasMgmtOverride() || keyFile || managed || getDirectEnvBreakGlassKey());

  const verifyBreakGlassKey = async (
    suppliedKey: string,
  ): Promise<{ ok: true } | { ok: false; status: 401 | 503; error: string }> => {
    const mcpToken = await upstreamKey();

    if (vault.hasMgmtOverride()) {
      if (mcpToken && vault.verifyMgmtOverride(mcpToken)) {
        return { ok: false, status: 503, error: 'separate_admin_key_required' };
      }
      return vault.verifyMgmtOverride(suppliedKey)
        ? { ok: true }
        : { ok: false, status: 401, error: 'invalid_admin_key' };
    }

    if (keyFile) {
      try {
        const expected = Buffer.from((await readFile(keyFile, 'utf8')).trim(), 'utf8');
        if (mcpToken && expected.toString('utf8') === mcpToken) {
          return { ok: false, status: 503, error: 'separate_admin_key_required' };
        }
        const supplied = Buffer.from(suppliedKey, 'utf8');
        const valid =
          expected.length >= 16 &&
          supplied.length === expected.length &&
          timingSafeEqual(expected, supplied);
        return valid ? { ok: true } : { ok: false, status: 401, error: 'invalid_admin_key' };
      } catch {
        return { ok: false, status: 503, error: 'admin_key_unavailable' };
      }
    }

    if (managed) {
      try {
        if (mcpToken && (await managed.verify(mcpToken))) {
          return { ok: false, status: 503, error: 'separate_admin_key_required' };
        }
        const valid = await managed.verify(suppliedKey);
        return valid ? { ok: true } : { ok: false, status: 401, error: 'invalid_admin_key' };
      } catch {
        const envKey = getDirectEnvBreakGlassKey();
        if (!envKey) {
          return { ok: false, status: 503, error: 'admin_key_unavailable' };
        }
      }
    }

    const envKey = getDirectEnvBreakGlassKey();
    if (!envKey) {
      return { ok: false, status: 503, error: 'admin_key_unavailable' };
    }
    if (mcpToken && envKey === mcpToken) {
      return { ok: false, status: 503, error: 'separate_admin_key_required' };
    }
    const expected = Buffer.from(envKey, 'utf8');
    const supplied = Buffer.from(suppliedKey, 'utf8');
    const valid =
      expected.length >= 8 &&
      supplied.length === expected.length &&
      timingSafeEqual(expected, supplied);
    return valid ? { ok: true } : { ok: false, status: 401, error: 'invalid_admin_key' };
  };

  const csrfSeedFor = (claims: SessionClaims): string => `${claims.jti}:${claims.iat}:${claims.epoch}`;

  const encodeSessionCookie = (claims: SessionClaims): string => {
    const payloadB64 = Buffer.from(JSON.stringify(claims), 'utf8').toString('base64url');
    const sig = ring.signSessionPayload(payloadB64);
    return `${payloadB64}.${sig}`;
  };

  const issueSessionCookie = (
    req: Request,
    res: Response,
    identity: { sub: string; user: string; email?: string; auth: 'oidc' | 'break_glass' },
  ): SessionClaims => {
    const effOidc = oidcManager.resolveEffective(
      vault.getOidcOverride(),
      ring,
      vault.getSettings().public_base_url,
    );
    const nowSec = Math.floor(Date.now() / 1000);
    const claims: SessionClaims = {
      v: 2,
      jti: randomBytes(16).toString('hex'),
      sub: identity.sub,
      user: identity.user,
      email: identity.email,
      auth: identity.auth,
      epoch: vault.getSessionEpoch(),
      iat: nowSec,
      last: nowSec,
      maxExp: nowSec + effOidc.sessionMaxTtlSecs,
    };
    const token = encodeSessionCookie(claims);
    res.cookie('workspace_admin', token, {
      httpOnly: true,
      sameSite: 'lax',
      secure: isSecureRequest(req),
      path: '/',
      maxAge: effOidc.sessionMaxTtlSecs * 1000,
    });
    return claims;
  };

  const clearSessionCookies = (req: Request, res: Response): void => {
    const secure = isSecureRequest(req);
    res.clearCookie('workspace_admin', { httpOnly: true, sameSite: 'lax', secure, path: '/' });
    res.clearCookie('workspace_admin', { path: '/admin' });
  };

  const readValidSession = (req: Request, res: Response): SessionClaims | null => {
    const cookies = parseCookies(req.headers.cookie);
    const raw = cookies.workspace_admin;
    if (!raw) return null;
    const dot = raw.indexOf('.');
    if (dot <= 0) return null;
    const payloadB64 = raw.slice(0, dot);
    const sigB64 = raw.slice(dot + 1);
    const sigRes = ring.verifySessionSignature(payloadB64, sigB64);
    if (!sigRes.valid) return null;

    let claims: SessionClaims;
    try {
      claims = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as SessionClaims;
    } catch {
      return null;
    }
    if (
      claims.v !== 2 ||
      !claims.jti ||
      revokedJtis.has(claims.jti) ||
      claims.epoch !== vault.getSessionEpoch()
    ) {
      return null;
    }
    const effOidc = oidcManager.resolveEffective(
      vault.getOidcOverride(),
      ring,
      vault.getSettings().public_base_url,
    );
    const nowSec = Math.floor(Date.now() / 1000);
    if (nowSec > claims.maxExp || nowSec - claims.last > effOidc.sessionIdleTtlSecs) {
      return null;
    }

    if (nowSec - claims.last >= 60 || sigRes.fromOld) {
      const refreshed: SessionClaims = { ...claims, last: nowSec };
      res.cookie('workspace_admin', encodeSessionCookie(refreshed), {
        httpOnly: true,
        sameSite: 'lax',
        secure: isSecureRequest(req),
        path: '/',
        maxAge: Math.max(60, refreshed.maxExp - nowSec) * 1000,
      });
      return refreshed;
    }
    return claims;
  };

  // Global query-token rejection guard on this Express app
  app.use((req, res, next) => {
    if (hasForbiddenQuerySecret(req.query as Record<string, unknown>)) {
      applySecurityHeaders(res, true);
      res.status(400).json({
        error: 'query_token_forbidden',
        message: 'Passing secrets or tokens in URL query parameters is forbidden.',
      });
      return;
    }
    next();
  });

  // Static Login Assets
  app.get('/login.html', (_req, res) => {
    applySecurityHeaders(res, true);
    res.type('html').send(loginHtml);
  });

  app.get('/login.css', (_req, res) => {
    applySecurityHeaders(res, false);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('text/css').send(loginCss);
  });

  app.get('/login.js', (_req, res) => {
    applySecurityHeaders(res, false);
    res.setHeader('Cache-Control', 'no-cache');
    res.type('application/javascript').send(loginJs);
  });

  // Auth Session & OIDC Routes (/api/auth/*)
  const authRouter = express.Router();
  authRouter.use((_req, res, next) => {
    applySecurityHeaders(res, true);
    next();
  });
  authRouter.use(express.json({ limit: '32kb' }));

  const handleSessionGet = (req: Request, res: Response): void => {
    const effOidc = oidcManager.resolveEffective(
      vault.getOidcOverride(),
      ring,
      vault.getSettings().public_base_url,
    );
    const oidcReady = Boolean(effOidc.enabled && effOidc.issuerUrl && effOidc.clientId);
    const claims = readValidSession(req, res);
    if (!claims) {
      res.status(200).json({
        authenticated: false,
        oidc_enabled: oidcReady,
        oidc_client_id: effOidc.clientId,
        break_glass_enabled: isBreakGlassConfigured(),
      });
      return;
    }
    res.status(200).json({
      authenticated: true,
      user: claims.user,
      sub: claims.sub,
      email: claims.email || '',
      auth_method: claims.auth,
      csrf_token: ring.deriveCsrfToken(csrfSeedFor(claims)),
      oidc_enabled: oidcReady,
      oidc_client_id: effOidc.clientId,
    });
  };

  authRouter.get('/session', handleSessionGet);
  authRouter.get('/status', handleSessionGet);

  authRouter.post(
    '/login',
    wrapAsync(async (req, res) => {
      if (!isSameOriginMutation(req, vault.getSettings().public_base_url)) {
        res.status(403).json({ error: 'origin_rejected', message: 'Cross-origin sign-in rejected.' });
        return;
      }
      const ip = req.ip || 'unknown';
      if (!loginLimiter.allow(ip)) {
        res.status(429).json({ error: 'login_rate_limited', message: 'Too many sign-in attempts.' });
        return;
      }
      const suppliedKey = typeof req.body?.key === 'string' ? req.body.key : '';
      const check = await verifyBreakGlassKey(suppliedKey);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      const claims = issueSessionCookie(req, res, {
        sub: 'break-glass:admin',
        user: 'admin',
        auth: 'break_glass',
      });
      vault.pushAudit({
        actor: 'admin',
        action: 'auth.login.break_glass',
        target: 'session',
        ip,
      });
      res.status(200).json({
        ok: true,
        authenticated: true,
        user: claims.user,
        auth_method: claims.auth,
        csrf_token: ring.deriveCsrfToken(csrfSeedFor(claims)),
      });
    }),
  );

  authRouter.all('/logout', (req, res) => {
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'POST');
      res.status(405).json({ error: 'method_not_allowed', message: 'Use POST /api/auth/logout.' });
      return;
    }
    const claims = readValidSession(req, res);
    if (!claims) {
      res.status(401).json({ error: 'admin_login_required' });
      return;
    }
    const suppliedCsrf = req.get('X-CSRF-Token') || '';
    if (
      !isSameOriginMutation(req, vault.getSettings().public_base_url) ||
      !ring.verifyCsrfToken(csrfSeedFor(claims), suppliedCsrf)
    ) {
      res.status(403).json({ error: 'csrf_invalid', message: 'CSRF validation failed.' });
      return;
    }
    revokedJtis.add(claims.jti);
    clearSessionCookies(req, res);
    vault.pushAudit({
      actor: claims.user,
      action: 'auth.logout',
      target: 'session',
      ip: req.ip || 'unknown',
    });
    res.status(200).json({ ok: true, local_only: true });
  });

  authRouter.get(
    '/oidc/login',
    wrapAsync(async (req, res) => {
      const publicBase = vault.getSettings().public_base_url;
      const effOidc = oidcManager.resolveEffective(vault.getOidcOverride(), ring, publicBase);
      if (!effOidc.enabled || !effOidc.issuerUrl || !effOidc.clientId) {
        res.redirect(303, '/login.html?oidc_error=oidc_disabled');
        return;
      }
      const proto = isSecureRequest(req) ? 'https' : 'http';
      const fallbackOrigin = `${proto}://${directHostAuthority(req) || 'localhost'}`;
      try {
        const { redirectUrl, txCookieValue } = await oidcManager.beginLogin(effOidc, ring, fallbackOrigin);
        res.cookie('workspace_oidc_tx', txCookieValue, {
          httpOnly: true,
          sameSite: 'lax',
          secure: isSecureRequest(req),
          path: '/api/auth/oidc',
          maxAge: 300_000,
        });
        res.redirect(302, redirectUrl);
      } catch {
        res.redirect(303, '/login.html?oidc_error=discovery_failed');
      }
    }),
  );

  authRouter.get(
    '/oidc/callback',
    wrapAsync(async (req, res) => {
      const secure = isSecureRequest(req);
      const cookies = parseCookies(req.headers.cookie);
      const txCookie = cookies.workspace_oidc_tx || '';
      res.clearCookie('workspace_oidc_tx', {
        httpOnly: true,
        sameSite: 'lax',
        secure,
        path: '/api/auth/oidc',
      });

      if (typeof req.query.error === 'string' && req.query.error) {
        res.redirect(303, '/login.html?oidc_error=access_denied');
        return;
      }
      const code = typeof req.query.code === 'string' ? req.query.code : '';
      const state = typeof req.query.state === 'string' ? req.query.state : '';
      if (!code || !state || !txCookie) {
        res.redirect(303, '/login.html?oidc_error=tx_invalid');
        return;
      }

      const effOidc = oidcManager.resolveEffective(
        vault.getOidcOverride(),
        ring,
        vault.getSettings().public_base_url,
      );
      try {
        const identity = await oidcManager.completeCallback(effOidc, ring, code, state, txCookie);
        issueSessionCookie(req, res, {
          sub: identity.sub,
          user: identity.username || identity.email || identity.sub,
          email: identity.email,
          auth: 'oidc',
        });
        vault.pushAudit({
          actor: identity.username || identity.email || identity.sub,
          action: 'auth.login.oidc',
          target: effOidc.clientId,
          ip: req.ip || 'unknown',
        });
        res.redirect(303, '/admin');
      } catch (err) {
        const reason = (err as Error).message || 'oidc_failed';
        if (reason === 'not_allowed') {
          vault.pushAudit({
            actor: 'unlisted_oidc_user',
            action: 'auth.oidc.denied',
            target: effOidc.clientId,
            ip: req.ip || 'unknown',
          });
          res.redirect(303, '/login.html?oidc_error=oidc_user_not_allowed');
          return;
        }
        const safeCode = [
          'tx_invalid',
          'tx_expired',
          'state_mismatch',
          'token_exchange',
          'invalid_token',
          'nonce_mismatch',
          'oidc_disabled',
        ].includes(reason)
          ? reason
          : 'oidc_failed';
        res.redirect(303, `/login.html?oidc_error=${encodeURIComponent(safeCode)}`);
      }
    }),
  );

  app.use('/api/auth', authRouter);

  // Shared OAuth file upload & consent helpers (used by both /api/admin/* and legacy /admin/*)
  const handleCredentialsUpload = async (req: Request, res: Response, actor: string): Promise<void> => {
    if (!validDesktopCredentials(req.body)) {
      res.status(400).json({ error: 'desktop_oauth_json_required' });
      return;
    }
    const credPath = process.env.GOOGLE_DRIVE_OAUTH_CREDENTIALS;
    if (!credPath) {
      res.status(503).json({ error: 'oauth_path_not_configured' });
      return;
    }
    if (writing || active) {
      res.status(409).json({ error: 'configuration_busy' });
      return;
    }
    writing = true;
    const tmp = `${credPath}.tmp-${randomBytes(8).toString('hex')}`;
    try {
      try {
        const s = await lstat(credPath);
        if (!s.isFile() || s.isSymbolicLink()) throw new Error('unsafe_path');
        await copyFile(credPath, `${credPath}.bak-${Date.now()}`, constants.COPYFILE_EXCL);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
      }
      await writeFile(tmp, JSON.stringify(req.body), { mode: 0o600, flag: 'wx' });
      await rename(tmp, credPath);
      vault.pushAudit({ actor, action: 'oauth.credentials.upload', target: 'desktop_oauth', ip: req.ip || 'unknown' });
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'credentials_write_failed' });
    } finally {
      writing = false;
      await unlink(tmp).catch(() => undefined);
    }
  };

  const handleConsentStart = async (req: Request, res: Response, actor: string): Promise<void> => {
    const { alias, gmail } = req.body ?? {};
    if (typeof alias !== 'string' || !ALIAS_PATTERN.test(alias) || !['read', 'drafts'].includes(gmail)) {
      res.status(400).json({ error: 'invalid_consent_request' });
      return;
    }
    if (active || writing || pending?.state === 'starting') {
      res.status(409).json({ error: 'consent_busy' });
      return;
    }
    pending = { state: 'starting', alias };
    try {
      const sys = await deps.getSystem();
      const scopes = [
        ...new Set([
          ...(sys.store.get(alias)?.scope.split(/\s+/).filter(Boolean) ??
            ['drive.file', 'documents', 'spreadsheets', 'presentations'].map((s) => SCOPE_ALIASES[s])),
          SCOPE_ALIASES['gmail.readonly'],
          ...(gmail === 'drafts' ? [SCOPE_ALIASES['gmail.compose']] : []),
          ...USERINFO_SCOPES,
        ]),
      ];
      const flow = await deps.startConsent(alias, scopes);
      active = flow;
      pending = { state: 'waiting', alias, callbackPort: flow.callbackPort };
      const timer = setTimeout(() => {
        if (active === flow) {
          active = undefined;
          pending = { state: 'expired', alias };
          void flow.cancel();
        }
      }, 600_000);
      timer.unref();
      flow.completion
        .then(
          () => {
            if (active === flow) pending = { state: 'completed', alias };
          },
          () => {
            if (active === flow) pending = { state: 'failed', alias };
          },
        )
        .finally(() => {
          clearTimeout(timer);
          if (active === flow) active = undefined;
        });
      vault.pushAudit({ actor, action: 'oauth.consent.start', target: alias, ip: req.ip || 'unknown' });
      res.json({ authUrl: flow.authUrl, callbackPort: flow.callbackPort });
    } catch {
      pending = { state: 'failed', alias };
      res.status(500).json({ error: 'consent_start_failed' });
    }
  };

  const handleConsentCancel = async (req: Request, res: Response, actor: string): Promise<void> => {
    const flow = active;
    if (pending?.state === 'starting') {
      res.status(409).json({ error: 'consent_starting' });
      return;
    }
    active = undefined;
    if (flow) await flow.cancel();
    pending = undefined;
    vault.pushAudit({ actor, action: 'oauth.consent.cancel', target: 'consent', ip: req.ip || 'unknown' });
    res.json({ ok: true });
  };

  // Blueprint v3.0 Admin API (/api/admin/* and /api/oidc* aliases)
  const apiAdmin = express.Router();
  apiAdmin.use((_req, res, next) => {
    applySecurityHeaders(res, true);
    next();
  });
  apiAdmin.use(express.json({ limit: '64kb' }));
  apiAdmin.use((req, res, next) => {
    const claims = readValidSession(req, res);
    if (!claims) {
      res.status(401).json({ error: 'admin_login_required' });
      return;
    }
    res.locals.claims = claims;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const suppliedCsrf = req.get('X-CSRF-Token') || '';
      if (
        !isSameOriginMutation(req, vault.getSettings().public_base_url) ||
        !ring.verifyCsrfToken(csrfSeedFor(claims), suppliedCsrf)
      ) {
        res.status(403).json({ error: 'csrf_invalid', message: 'CSRF validation failed.' });
        return;
      }
    }
    next();
  });

  const buildOverviewPayload = async (claims: SessionClaims) => {
    let accounts: Array<{
      alias: string;
      email: string;
      pendingIdentity: boolean;
      scopes: string[];
      isDefault: boolean;
      hasRefreshToken: boolean;
      expiryDate?: number;
    }> = [];
    let localOAuthMode = false;
    let tokenStorePath: string | undefined = process.env.GOOGLE_DRIVE_MCP_TOKEN_PATH;
    try {
      const sys = await deps.getSystem();
      localOAuthMode = sys.mode === 'local-oauth';
      tokenStorePath = sys.store.getFilePath();
      accounts = sys.store.list().map((a) => ({
        alias: a.alias,
        email: a.email,
        pendingIdentity: Boolean(a.pendingIdentity),
        scopes: a.scope.split(/\s+/).filter(Boolean),
        isDefault: sys.store.getDefault() === a.alias,
        hasRefreshToken: Boolean(a.refreshToken),
        expiryDate: a.expiryDate,
      }));
    } catch {
      accounts = [];
    }

    const fileEntries = await Promise.all(
      (
        [
          ['oauth', process.env.GOOGLE_DRIVE_OAUTH_CREDENTIALS],
          ['accounts', tokenStorePath],
          ['mcpBearer', process.env.MCP_HTTP_BEARER_TOKEN_FILE],
        ] as const
      ).map(async ([kind, p]) => {
        if (!p) {
          const envBearerPresent = kind === 'mcpBearer' && Boolean(process.env.MCP_HTTP_BEARER_TOKEN);
          return { kind, present: envBearerPresent, bytes: envBearerPresent ? 64 : 0 };
        }
        try {
          const s = await stat(p);
          return { kind, present: true, bytes: s.size, modifiedAt: s.mtime.toISOString() };
        } catch {
          return { kind, present: false, bytes: 0 };
        }
      }),
    );

    const runtimeSettings = vault.getSettings();
    const effOidc = oidcManager.resolveEffective(vault.getOidcOverride(), ring, runtimeSettings.public_base_url);

    return {
      session: {
        authenticated: true,
        user: claims.user,
        sub: claims.sub,
        email: claims.email || '',
        auth_method: claims.auth,
      },
      csrf_token: ring.deriveCsrfToken(csrfSeedFor(claims)),
      local_oauth_mode: localOAuthMode,
      accounts,
      files: fileEntries,
      consent: pending ?? null,
      api_keys: vault.listApiKeys(),
      oidc: oidcManager.toPublicView(effOidc),
      connectors: vault.listConnectors(),
      runtime_settings: runtimeSettings,
      settings: {
        resourcesDisabled:
          process.env.GOOGLE_DRIVE_MCP_DISABLE_RESOURCES === '1' || process.argv.includes('--no-resources'),
        allowedHosts: process.env.MCP_HTTP_ALLOWED_HOSTS || 'localhost, 127.0.0.1',
      },
      audit: vault.listAudit(20),
    };
  };

  apiAdmin.get(
    '/overview',
    wrapAsync(async (_req, res) => {
      const claims = res.locals.claims as SessionClaims;
      res.json(await buildOverviewPayload(claims));
    }),
  );

  apiAdmin.get(
    '/status',
    wrapAsync(async (_req, res) => {
      const claims = res.locals.claims as SessionClaims;
      res.json(await buildOverviewPayload(claims));
    }),
  );

  // Editable cfg_or_env OIDC handlers
  const handleOidcGet = (_req: Request, res: Response): void => {
    const eff = oidcManager.resolveEffective(
      vault.getOidcOverride(),
      ring,
      vault.getSettings().public_base_url,
    );
    res.json(oidcManager.toPublicView(eff));
  };

  const handleOidcPut = (req: Request, res: Response): void => {
    const claims = res.locals.claims as SessionClaims;
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const updated = oidcManager.buildUpdatedOverride(vault.getOidcOverride(), body, ring);
      vault.setOidcOverride(updated);
      const eff = oidcManager.resolveEffective(updated, ring, vault.getSettings().public_base_url);
      vault.pushAudit({
        actor: claims.user,
        action: 'oidc.update',
        target: eff.clientId,
        ip: req.ip || 'unknown',
      });
      res.json(oidcManager.toPublicView(eff));
    } catch (err) {
      res.status(400).json({ error: 'invalid_oidc_config', message: (err as Error).message });
    }
  };

  const handleOidcTest = wrapAsync(async (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const eff = oidcManager.resolveEffective(
      vault.getOidcOverride(),
      ring,
      vault.getSettings().public_base_url,
    );
    const candidateIssuer =
      typeof req.body?.issuer_url === 'string' && req.body.issuer_url.trim()
        ? req.body.issuer_url.trim()
        : eff.issuerUrl;
    if (!candidateIssuer) {
      res.status(400).json({ error: 'issuer_required', message: 'Provide an Issuer URL before testing discovery.' });
      return;
    }
    try {
      const probe = await oidcManager.probeDiscovery(candidateIssuer);
      vault.pushAudit({
        actor: claims.user,
        action: 'oidc.test',
        target: probe.issuer,
        ip: req.ip || 'unknown',
      });
      res.json(probe);
    } catch (err) {
      const msg = (err as Error).message || 'OIDC discovery probe failed';
      const isValidation =
        msg.includes('URL') || msg.includes('HTTPS') || msg.includes('Blocked') || msg.includes('SSRF');
      res.status(isValidation ? 400 : 502).json({ error: 'oidc_discovery_failed', message: msg });
    }
  });

  const handleOidcReset = (req: Request, res: Response): void => {
    const claims = res.locals.claims as SessionClaims;
    vault.resetOidcOverride();
    oidcManager.clearCaches();
    const eff = oidcManager.resolveEffective(
      vault.getOidcOverride(),
      ring,
      vault.getSettings().public_base_url,
    );
    vault.pushAudit({
      actor: claims.user,
      action: 'oidc.reset',
      target: eff.clientId,
      ip: req.ip || 'unknown',
    });
    res.json(oidcManager.toPublicView(eff));
  };

  apiAdmin.get('/oidc', handleOidcGet);
  apiAdmin.put('/oidc', handleOidcPut);
  apiAdmin.post('/oidc/test', handleOidcTest);
  apiAdmin.post('/oidc/reset', handleOidcReset);

  // Vault API Keys CRUD
  apiAdmin.get('/api-keys', (_req, res) => {
    res.json({ items: vault.listApiKeys() });
  });

  apiAdmin.post('/api-keys', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    try {
      const label = typeof req.body?.label === 'string' ? req.body.label : '';
      const scopes = Array.isArray(req.body?.scopes) ? (req.body.scopes as string[]) : undefined;
      const legacyHashOnly = req.body?.legacy_hash_only === true;
      const created = vault.createApiKey({ label, scopes, legacyHashOnly });
      vault.pushAudit({
        actor: claims.user,
        action: 'apikey.create',
        target: created.item.label,
        ip: req.ip || 'unknown',
      });
      res.status(201).json(created);
    } catch (err) {
      res.status(400).json({ error: 'invalid_api_key_request', message: (err as Error).message });
    }
  });

  apiAdmin.post('/api-keys/:id/copy', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const ip = req.ip || 'unknown';
    if (!copyLimiter.allow(ip)) {
      res.status(429).json({ error: 'copy_rate_limited', message: 'Secret copy rate limit exceeded (15 per 5 minutes).' });
      return;
    }
    const result = vault.copyApiKey(req.params.id);
    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'secret.copy',
      target: `api_key:${result.item.label}`,
      ip,
    });
    res.json({ id: result.item.id, secret: result.secret, item: result.item });
  });

  apiAdmin.post('/api-keys/:id/rotate', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const rotated = vault.rotateApiKey(req.params.id);
    if (!rotated) {
      res.status(404).json({ error: 'key_not_found', message: 'API key not found.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'apikey.rotate',
      target: rotated.item.label,
      ip: req.ip || 'unknown',
    });
    res.json(rotated);
  });

  apiAdmin.post('/api-keys/:id/revoke', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const revoked = vault.revokeApiKey(req.params.id);
    if (!revoked) {
      res.status(404).json({ error: 'key_not_found', message: 'API key not found.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'apikey.revoke',
      target: revoked.label,
      ip: req.ip || 'unknown',
    });
    res.json({ item: revoked });
  });

  apiAdmin.delete('/api-keys/:id', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const ok = vault.deleteApiKey(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'key_not_found', message: 'API key not found.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'apikey.delete',
      target: req.params.id,
      ip: req.ip || 'unknown',
    });
    res.json({ ok: true });
  });

  // Rule T1 Direct Business MCP Hub Connectors CRUD
  apiAdmin.get('/mcp-connectors', (_req, res) => {
    res.json({ items: vault.listConnectors() });
  });

  apiAdmin.post('/mcp-connectors', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    try {
      const out = vault.createOrUpdateConnector({
        id: typeof req.body?.id === 'string' ? req.body.id : undefined,
        name: typeof req.body?.name === 'string' ? req.body.name : undefined,
        hub_url: typeof req.body?.hub_url === 'string' ? req.body.hub_url : undefined,
        account_alias: typeof req.body?.account_alias === 'string' ? req.body.account_alias : undefined,
        delegation_secret: typeof req.body?.delegation_secret === 'string' ? req.body.delegation_secret : undefined,
      });
      vault.pushAudit({
        actor: claims.user,
        action: out.created ? 'mcp.connector.create' : 'mcp.connector.update',
        target: out.item.name,
        ip: req.ip || 'unknown',
      });
      res.status(out.created ? 201 : 200).json(out);
    } catch (err) {
      res.status(400).json({ error: 'invalid_connector', message: (err as Error).message });
    }
  });

  apiAdmin.post('/mcp-connectors/:id/copy', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const ip = req.ip || 'unknown';
    if (!copyLimiter.allow(ip)) {
      res.status(429).json({ error: 'copy_rate_limited', message: 'Secret copy rate limit exceeded (15 per 5 minutes).' });
      return;
    }
    const field = req.body?.field === 'delegation' ? 'delegation' : 'pairing';
    const result = vault.copyConnectorSecret(req.params.id, field);
    if (result.status !== 200) {
      res.status(result.status).json({ error: result.error, message: result.message });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'secret.copy',
      target: `connector:${result.item.name}:${field}`,
      ip,
    });
    res.json({ id: result.item.id, secret: result.secret, item: result.item });
  });

  apiAdmin.post('/mcp-connectors/:id/rotate', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const rotated = vault.rotateConnector(req.params.id);
    if (!rotated) {
      res.status(404).json({ error: 'connector_not_found', message: 'Connector not found.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'mcp.connector.rotate',
      target: rotated.item.name,
      ip: req.ip || 'unknown',
    });
    res.json(rotated);
  });

  apiAdmin.post('/mcp-connectors/:id/revoke', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const revoked = vault.revokeConnector(req.params.id);
    if (!revoked) {
      res.status(404).json({ error: 'connector_not_found', message: 'Connector not found.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'mcp.connector.revoke',
      target: revoked.name,
      ip: req.ip || 'unknown',
    });
    res.json({ item: revoked });
  });

  apiAdmin.post('/mcp-connectors/:id/test', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const conn = vault.getConnector(req.params.id);
    if (!conn) {
      res.status(404).json({ error: 'connector_not_found', message: 'Connector not found.' });
      return;
    }
    if (conn.status !== 'active') {
      res.status(409).json({ error: 'connector_revoked', message: 'Connector is revoked. Rotate credentials first.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'mcp.connector.test',
      target: conn.name,
      ip: req.ip || 'unknown',
    });
    res.json({
      ok: true,
      connector_id: conn.id,
      status: conn.status,
      hub_url: conn.hub_url,
      endpoint: conn.upstream_endpoint,
      account_alias: conn.account_alias,
      summary: `${conn.name} ready · /mcp transport active · target ${conn.hub_url}`,
    });
  });

  apiAdmin.delete('/mcp-connectors/:id', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    const out = vault.deleteConnector(req.params.id);
    if (!out.deleted) {
      res.status(404).json({ error: 'connector_not_found', message: 'Connector not found.' });
      return;
    }
    vault.pushAudit({
      actor: claims.user,
      action: 'mcp.connector.delete',
      target: req.params.id,
      ip: req.ip || 'unknown',
    });
    res.json({ ok: true, resetPrimary: out.resetPrimary ?? null });
  });

  // Decluttered Runtime Settings & Session Management
  apiAdmin.get('/settings', (_req, res) => {
    res.json(vault.getSettings());
  });

  apiAdmin.put('/settings', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    try {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const updated = vault.updateSettings(body);
      vault.pushAudit({
        actor: claims.user,
        action: 'settings.update',
        target: 'workspace_preferences',
        ip: req.ip || 'unknown',
      });
      res.json(updated);
    } catch (err) {
      res.status(400).json({ error: 'invalid_settings', message: (err as Error).message });
    }
  });

  apiAdmin.post('/sessions/revoke-all', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    vault.bumpSessionEpoch();
    revokedJtis.clear();
    clearSessionCookies(req, res);
    vault.pushAudit({
      actor: claims.user,
      action: 'auth.sessions.revoke_all',
      target: 'all_sessions',
      ip: req.ip || 'unknown',
    });
    res.json({ ok: true });
  });

  apiAdmin.post(
    '/management-key/rotate',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      const { currentKey, replacementKey } = req.body ?? {};
      if (
        typeof currentKey !== 'string' ||
        typeof replacementKey !== 'string' ||
        replacementKey.length < 16 ||
        replacementKey.length > 256 ||
        replacementKey === currentKey
      ) {
        res.status(400).json({
          error: 'invalid_replacement_key',
          message: 'Replacement key must be 16 to 256 characters and differ from current key.',
        });
        return;
      }
      if (!rotateLimiter.allow(req.ip || 'rotation')) {
        res.status(429).json({ error: 'rotation_rate_limited' });
        return;
      }
      if (replacementKey === (await upstreamKey())) {
        res.status(400).json({ error: 'separate_admin_key_required' });
        return;
      }
      const check = await verifyBreakGlassKey(currentKey);
      if (!check.ok) {
        res.status(403).json({ error: 'invalid_current_key', message: 'Current recovery key is incorrect.' });
        return;
      }
      if (managed && !vault.hasMgmtOverride() && replacementKey.length >= 32) {
        try {
          await managed.rotate(currentKey, replacementKey);
        } catch {
          // persisted in encrypted runtime vault override below
        }
      }
      vault.setMgmtOverride(replacementKey);
      revokedJtis.clear();
      clearSessionCookies(req, res);
      vault.pushAudit({
        actor: claims.user,
        action: 'mgmt.rotate',
        target: 'recovery_key',
        ip: req.ip || 'unknown',
      });
      res.json({ ok: true });
    }),
  );

  // Account management & OAuth consent under /api/admin/*
  apiAdmin.post(
    '/accounts/:alias/default',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      const alias = String(req.params.alias || '');
      const sys = await deps.getSystem();
      if (sys.mode !== 'local-oauth') {
        res.status(409).json({ error: 'not_local_oauth_mode' });
        return;
      }
      if (!sys.store.get(alias)) {
        res.status(404).json({ error: 'account_not_found' });
        return;
      }
      await sys.store.setDefault(alias);
      vault.pushAudit({ actor: claims.user, action: 'account.set_default', target: alias, ip: req.ip || 'unknown' });
      res.json({ ok: true });
    }),
  );

  apiAdmin.delete(
    '/accounts/:alias',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      const alias = String(req.params.alias || '');
      const sys = await deps.getSystem();
      if (sys.mode !== 'local-oauth') {
        res.status(409).json({ error: 'not_local_oauth_mode' });
        return;
      }
      if (!sys.store.get(alias)) {
        res.status(404).json({ error: 'account_not_found' });
        return;
      }
      await sys.store.remove(alias);
      sys.factory.evict(alias);
      vault.pushAudit({ actor: claims.user, action: 'account.remove', target: alias, ip: req.ip || 'unknown' });
      res.json({ ok: true });
    }),
  );

  apiAdmin.post(
    '/credentials',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      await handleCredentialsUpload(req, res, claims.user);
    }),
  );

  apiAdmin.post(
    '/consent',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      await handleConsentStart(req, res, claims.user);
    }),
  );

  apiAdmin.post(
    '/consent/cancel',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      await handleConsentCancel(req, res, claims.user);
    }),
  );

  app.use('/api/admin', apiAdmin);

  // /api/oidc* aliases protected by the exact same apiAdmin middleware
  const apiOidcAlias = express.Router();
  apiOidcAlias.use((_req, res, next) => {
    applySecurityHeaders(res, true);
    next();
  });
  apiOidcAlias.use(express.json({ limit: '64kb' }));
  apiOidcAlias.use((req, res, next) => {
    const claims = readValidSession(req, res);
    if (!claims) {
      res.status(401).json({ error: 'admin_login_required' });
      return;
    }
    res.locals.claims = claims;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const suppliedCsrf = req.get('X-CSRF-Token') || '';
      if (
        !isSameOriginMutation(req, vault.getSettings().public_base_url) ||
        !ring.verifyCsrfToken(csrfSeedFor(claims), suppliedCsrf)
      ) {
        res.status(403).json({ error: 'csrf_invalid', message: 'CSRF validation failed.' });
        return;
      }
    }
    next();
  });
  apiOidcAlias.get('/', handleOidcGet);
  apiOidcAlias.put('/', handleOidcPut);
  apiOidcAlias.post('/test', handleOidcTest);
  apiOidcAlias.post('/reset', handleOidcReset);
  app.use('/api/oidc', apiOidcAlias);

  // Admin UI & Legacy /admin/* Router
  const router = express.Router();
  router.use((_req, res, next) => {
    applySecurityHeaders(res, true);
    next();
  });

  router.get('/favicon.svg', (_req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    res.send(ADMIN_ICON_SVG);
  });

  router.get('/theme.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('application/javascript').send(adminThemeJs);
  });

  router.get('/style.css', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('text/css').send(adminStyleCss);
  });

  router.get('/app.js', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache');
    res.type('application/javascript').send(adminAppJs);
  });

  router.get('/', (req, res) => {
    const claims = readValidSession(req, res);
    if (!claims) {
      res.redirect(303, '/login.html');
      return;
    }
    res.type('html').send(adminHtml);
  });

  // Same-origin + custom header check on legacy /admin/* mutations
  router.use((req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      if (req.get('X-Admin-Request') !== '1' || !isSameOriginMutation(req, vault.getSettings().public_base_url)) {
        res.status(403).json({ error: 'origin_rejected' });
        return;
      }
    }
    next();
  });

  router.use(express.json({ limit: '64kb' }));

  router.post(
    '/login',
    wrapAsync(async (req, res) => {
      const ip = req.ip ?? 'unknown';
      if (!loginLimiter.allow(ip)) {
        res.status(429).json({ error: 'login_rate_limited' });
        return;
      }
      const suppliedKey = typeof req.body?.key === 'string' ? req.body.key : '';
      const check = await verifyBreakGlassKey(suppliedKey);
      if (!check.ok) {
        res.status(check.status).json({ error: check.error });
        return;
      }
      issueSessionCookie(req, res, {
        sub: 'break-glass:admin',
        user: 'admin',
        auth: 'break_glass',
      });
      res.json({ ok: true });
    }),
  );

  router.use((req, res, next) => {
    const claims = readValidSession(req, res);
    if (!claims) {
      res.status(401).json({ error: 'admin_login_required' });
      return;
    }
    res.locals.claims = claims;
    next();
  });

  router.post('/logout', (req, res) => {
    const claims = res.locals.claims as SessionClaims;
    revokedJtis.add(claims.jti);
    clearSessionCookies(req, res);
    res.json({ ok: true });
  });

  router.post(
    '/management/rotate',
    wrapAsync(async (req, res) => {
      if (!managed) {
        res.status(409).json({ error: 'file_managed_key' });
        return;
      }
      const { currentKey, replacementKey } = req.body ?? {};
      if (
        typeof currentKey !== 'string' ||
        typeof replacementKey !== 'string' ||
        replacementKey.length < 32 ||
        replacementKey.length > 256 ||
        replacementKey === currentKey
      ) {
        res.status(400).json({ error: 'replacement_requires_32_to_256_characters' });
        return;
      }
      if (!rotateLimiter.allow('rotation')) {
        res.status(429).json({ error: 'rotation_rate_limited' });
        return;
      }
      try {
        if (replacementKey === (await upstreamKey())) {
          res.status(400).json({ error: 'separate_admin_key_required' });
          return;
        }
        await managed.rotate(currentKey, replacementKey);
        vault.bumpSessionEpoch();
        revokedJtis.clear();
        clearSessionCookies(req, res);
        res.json({ ok: true });
      } catch {
        res.status(403).json({ error: 'rotation_failed_check_current_key_and_storage' });
      }
    }),
  );

  router.get(
    '/status',
    wrapAsync(async (_req, res) => {
      try {
        const sys = await deps.getSystem();
        const files = await Promise.all(
          [
            ['oauth', process.env.GOOGLE_DRIVE_OAUTH_CREDENTIALS],
            ['accounts', sys.store.getFilePath()],
            ['mcpBearer', process.env.MCP_HTTP_BEARER_TOKEN_FILE],
          ].map(async ([kind, p]) => {
            try {
              const s = await stat(p ?? '');
              return { kind, path: p, present: true, bytes: s.size, modifiedAt: s.mtime.toISOString() };
            } catch {
              return { kind, path: p, present: false };
            }
          }),
        );
        res.json({
          access: {
            api: {
              configured: Boolean(
                process.env.MCP_HTTP_BEARER_TOKEN ||
                  process.env.MCP_HTTP_BEARER_TOKEN_FILE ||
                  vault.listApiKeys().some((k) => k.status === 'active'),
              ),
              source: 'vault',
              endpoint: '/mcp',
            },
            management: managed
              ? await managed.inventory()
              : { configured: isBreakGlassConfigured(), source: keyFile ? 'file' : 'runtime' },
          },
          settings: {
            resourcesDisabled:
              process.env.GOOGLE_DRIVE_MCP_DISABLE_RESOURCES === '1' || process.argv.includes('--no-resources'),
            allowedHosts: process.env.MCP_HTTP_ALLOWED_HOSTS || '',
            callbackHost: '127.0.0.1',
          },
          accounts: sys.store.list().map((a) => ({
            alias: a.alias,
            email: a.email,
            pendingIdentity: Boolean(a.pendingIdentity),
            scopes: a.scope.split(/\s+/),
            isDefault: sys.store.getDefault() === a.alias,
            hasRefreshToken: Boolean(a.refreshToken),
            expiryDate: a.expiryDate,
          })),
          files,
          consent: pending ?? null,
        });
      } catch {
        res.status(503).json({ error: 'account_store_unavailable' });
      }
    }),
  );

  router.post(
    '/credentials',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      await handleCredentialsUpload(req, res, claims.user);
    }),
  );

  router.post(
    '/consent',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      await handleConsentStart(req, res, claims.user);
    }),
  );

  router.post(
    '/consent/cancel',
    wrapAsync(async (req, res) => {
      const claims = res.locals.claims as SessionClaims;
      await handleConsentCancel(req, res, claims.user);
    }),
  );

  router.use((_err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    res.status(400).json({ error: 'invalid_admin_request' });
  });

  app.use('/admin', router);

  return {
    verifyMcpBearer: (rawToken: string) => vault.verifyMcpBearer(rawToken),
  };
}

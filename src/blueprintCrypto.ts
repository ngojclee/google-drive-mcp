import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
  scryptSync,
  timingSafeEqual,
} from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { join } from 'node:path';

export interface EncryptedEnvelope {
  $enc: 1;
  alg: 'AES-256-GCM';
  iv: string;
  tag: string;
  ct: string;
}

export function isEncryptedEnvelope(value: unknown): value is EncryptedEnvelope {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return (
    v.$enc === 1 &&
    v.alg === 'AES-256-GCM' &&
    typeof v.iv === 'string' &&
    typeof v.tag === 'string' &&
    typeof v.ct === 'string'
  );
}

export function decodeMasterSecret(raw: string): Buffer {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error('Empty master key material');
  }
  if (/^[0-9a-fA-F]{64,}$/.test(trimmed) && trimmed.length % 2 === 0) {
    const buf = Buffer.from(trimmed, 'hex');
    if (buf.length >= 32) return buf;
  }
  for (const enc of ['base64', 'base64url'] as const) {
    try {
      const buf = Buffer.from(trimmed, enc);
      if (buf.length >= 32) return buf;
    } catch {
      // fall through
    }
  }
  const utf8 = Buffer.from(trimmed, 'utf8');
  if (utf8.length >= 32) {
    return utf8;
  }
  throw new Error('LNC_MASTER_KEY must decode to at least 32 bytes');
}

function deriveSubkey(ikm: Buffer, purpose: string): Buffer {
  return Buffer.from(
    hkdfSync(
      'sha256',
      ikm,
      Buffer.from('lnc:google-drive-mcp:hkdf-salt:v1', 'utf8'),
      Buffer.from(`lnc:google-drive-mcp:${purpose}:v1`, 'utf8'),
      32,
    ),
  );
}

export class MasterKeyRing {
  private readonly vaultKek: Buffer;
  private readonly sessionKey: Buffer;
  private readonly oidcTxKey: Buffer;
  private readonly apiKeyPepper: Buffer;
  private readonly csrfKey: Buffer;
  private readonly previous: MasterKeyRing | null;

  constructor(ikm: Buffer, previous: MasterKeyRing | null = null) {
    this.vaultKek = deriveSubkey(ikm, 'vault-kek');
    this.sessionKey = deriveSubkey(ikm, 'session-hmac');
    this.oidcTxKey = deriveSubkey(ikm, 'oidc-tx');
    this.apiKeyPepper = deriveSubkey(ikm, 'api-key-pepper');
    this.csrfKey = deriveSubkey(ikm, 'csrf-hmac');
    this.previous = previous;
  }

  static fromEnvironment(configDir?: string): MasterKeyRing {
    const oldRaw = (process.env.LNC_MASTER_KEY_OLD || process.env.LNC_PREVIOUS_MASTER_KEY || '').trim();
    const prevRing = oldRaw ? new MasterKeyRing(decodeMasterSecret(oldRaw), null) : null;

    const currentRaw = (process.env.LNC_MASTER_KEY || '').trim();
    if (currentRaw) {
      return new MasterKeyRing(decodeMasterSecret(currentRaw), prevRing);
    }

    if (configDir) {
      try {
        mkdirSync(configDir, { recursive: true, mode: 0o700 });
        const keyPath = join(configDir, '.master.key');
        if (existsSync(keyPath)) {
          const persisted = readFileSync(keyPath, 'utf8').trim();
          if (persisted) {
            return new MasterKeyRing(decodeMasterSecret(persisted), prevRing);
          }
        }
        const generated = randomBytes(32);
        const tmp = `${keyPath}.tmp-${randomBytes(6).toString('hex')}`;
        try {
          writeFileSync(tmp, generated.toString('base64') + '\n', { mode: 0o600, flag: 'wx' });
          renameSync(tmp, keyPath);
        } finally {
          try {
            if (existsSync(tmp)) unlinkSync(tmp);
          } catch {
            // ignore cleanup failure
          }
        }
        return new MasterKeyRing(generated, prevRing);
      } catch {
        // Read-only or unavailable config dir in unit tests: fall back to ephemeral in-memory key
      }
    }

    return new MasterKeyRing(randomBytes(32), prevRing);
  }

  seal(aadContext: string, plaintext: string): EncryptedEnvelope {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.vaultKek, iv);
    cipher.setAAD(Buffer.from(`google-drive-mcp:${aadContext}`, 'utf8'));
    const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return {
      $enc: 1,
      alg: 'AES-256-GCM',
      iv: iv.toString('base64'),
      tag: tag.toString('base64'),
      ct: ct.toString('base64'),
    };
  }

  private openDirect(key: Buffer, aadContext: string, env: EncryptedEnvelope): string {
    const iv = Buffer.from(env.iv, 'base64');
    const tag = Buffer.from(env.tag, 'base64');
    const ct = Buffer.from(env.ct, 'base64');
    if (iv.length !== 12 || tag.length !== 16) {
      throw new Error('Invalid AES-256-GCM envelope dimensions');
    }
    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAAD(Buffer.from(`google-drive-mcp:${aadContext}`, 'utf8'));
    decipher.setAuthTag(tag);
    const pt = Buffer.concat([decipher.update(ct), decipher.final()]);
    return pt.toString('utf8');
  }

  openWithStatus(aadContext: string, env: EncryptedEnvelope): { plaintext: string; rotatedFromOld: boolean } {
    try {
      return { plaintext: this.openDirect(this.vaultKek, aadContext, env), rotatedFromOld: false };
    } catch (primaryErr) {
      if (this.previous) {
        return {
          plaintext: this.previous.openDirect(this.previous.vaultKek, aadContext, env),
          rotatedFromOld: true,
        };
      }
      throw primaryErr;
    }
  }

  open(aadContext: string, env: EncryptedEnvelope): string {
    return this.openWithStatus(aadContext, env).plaintext;
  }

  sealOidcTx(payloadJson: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.oidcTxKey, iv);
    cipher.setAAD(Buffer.from('google-drive-mcp:oidc-tx:v1', 'utf8'));
    const ct = Buffer.concat([cipher.update(payloadJson, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64url')}.${tag.toString('base64url')}.${ct.toString('base64url')}`;
  }

  openOidcTx(token: string): string | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const tryKey = (key: Buffer): string | null => {
      try {
        const iv = Buffer.from(parts[0], 'base64url');
        const tag = Buffer.from(parts[1], 'base64url');
        const ct = Buffer.from(parts[2], 'base64url');
        if (iv.length !== 12 || tag.length !== 16) return null;
        const decipher = createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAAD(Buffer.from('google-drive-mcp:oidc-tx:v1', 'utf8'));
        decipher.setAuthTag(tag);
        return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
      } catch {
        return null;
      }
    };
    return tryKey(this.oidcTxKey) ?? (this.previous ? tryKey(this.previous.oidcTxKey) : null);
  }

  signSessionPayload(payloadB64: string): string {
    return createHmac('sha256', this.sessionKey).update(payloadB64, 'utf8').digest('base64url');
  }

  verifySessionSignature(payloadB64: string, sigB64: string): { valid: boolean; fromOld: boolean } {
    const check = (key: Buffer): boolean => {
      const expected = createHmac('sha256', key).update(payloadB64, 'utf8').digest();
      let actual: Buffer;
      try {
        actual = Buffer.from(sigB64, 'base64url');
      } catch {
        return false;
      }
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    };
    if (check(this.sessionKey)) return { valid: true, fromOld: false };
    if (this.previous && check(this.previous.sessionKey)) return { valid: true, fromOld: true };
    return { valid: false, fromOld: false };
  }

  deriveCsrfToken(sessionId: string): string {
    return createHmac('sha256', this.csrfKey).update(`csrf:${sessionId}`, 'utf8').digest('base64url');
  }

  verifyCsrfToken(sessionId: string, supplied: string): boolean {
    if (!supplied || supplied.length > 256) return false;
    const check = (key: Buffer): boolean => {
      const expected = Buffer.from(
        createHmac('sha256', key).update(`csrf:${sessionId}`, 'utf8').digest('base64url'),
        'utf8',
      );
      const actual = Buffer.from(supplied, 'utf8');
      return actual.length === expected.length && timingSafeEqual(actual, expected);
    };
    return check(this.csrfKey) || (this.previous ? check(this.previous.csrfKey) : false);
  }

  hashApiKey(rawSecret: string): string {
    return `v1:${createHmac('sha256', this.apiKeyPepper).update(rawSecret, 'utf8').digest('hex')}`;
  }

  verifyApiKeyHash(rawSecret: string, storedHash: string): boolean {
    if (!rawSecret || !storedHash) return false;
    if (storedHash.startsWith('v1:')) {
      const hex = storedHash.slice(3);
      const check = (pepper: Buffer): boolean => {
        const expected = createHmac('sha256', pepper).update(rawSecret, 'utf8').digest();
        const actual = Buffer.from(hex, 'hex');
        return actual.length === expected.length && timingSafeEqual(actual, expected);
      };
      return check(this.apiKeyPepper) || (this.previous ? check(this.previous.apiKeyPepper) : false);
    }
    if (storedHash.startsWith('sha256:')) {
      const hex = storedHash.slice(7);
      const expected = createHmac('sha256', Buffer.alloc(0)).update(rawSecret, 'utf8');
      void expected;
      try {
        const { createHash } = requireNodeHash();
        const digest = createHash('sha256').update(rawSecret, 'utf8').digest();
        const actual = Buffer.from(hex, 'hex');
        return actual.length === digest.length && timingSafeEqual(actual, digest);
      } catch {
        return false;
      }
    }
    if (/^[0-9a-f]{64}$/i.test(storedHash)) {
      const { createHash } = requireNodeHash();
      const digest = createHash('sha256').update(rawSecret, 'utf8').digest();
      const actual = Buffer.from(storedHash, 'hex');
      return actual.length === digest.length && timingSafeEqual(actual, digest);
    }
    return false;
  }
}

import { createHash } from 'node:crypto';
function requireNodeHash() {
  return { createHash };
}

export function hashBreakGlassSecret(secret: string): { version: 2; salt: string; hash: string; createdAt: string } {
  const salt = randomBytes(32).toString('hex');
  const hash = scryptSync(secret, salt, 32, { N: 16384, r: 8, p: 1 }).toString('hex');
  return { version: 2, salt, hash, createdAt: new Date().toISOString() };
}

export function verifyBreakGlassSecret(secret: string, record: { salt: string; hash: string }): boolean {
  if (!secret || secret.length > 256) return false;
  try {
    const derived = scryptSync(secret, record.salt, 32, { N: 16384, r: 8, p: 1 });
    const expected = Buffer.from(record.hash, 'hex');
    return derived.length === expected.length && timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function maskSecretParts(raw: string): { prefix: string; last4: string; masked: string } {
  const t = raw.trim();
  if (!t) return { prefix: '', last4: '', masked: '' };
  if (t.length <= 8) {
    return { prefix: t.slice(0, 2), last4: t.slice(-2), masked: '••••••••' };
  }
  const prefix = t.slice(0, Math.min(8, t.length - 4));
  const last4 = t.slice(-4);
  return { prefix, last4, masked: `${prefix}••••••••${last4}` };
}

export function isBlankOrMaskedSecret(value: unknown): boolean {
  if (typeof value !== 'string') return true;
  const trimmed = value.trim();
  if (!trimmed) return true;
  if (/^[•*.]+$/.test(trimmed)) return true;
  return trimmed.includes('••••••••') || trimmed.includes('********');
}

export function generateRandomSecret(prefix: string, byteLen = 24): string {
  return `${prefix}_${randomBytes(byteLen).toString('base64url')}`;
}

export interface SsrfValidationOptions {
  requireHttpsUnlessLoopback?: boolean;
  blockPrivateLan?: boolean;
}

function isLoopbackHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return h === 'localhost' || h === '127.0.0.1' || h === '::1';
}

function isBlockedMetadataOrSpecialIp(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    h === '0.0.0.0' ||
    h === 'metadata.google.internal' ||
    h === 'metadata' ||
    h === '100.100.100.200' ||
    h === 'fd00:ec2::254'
  ) {
    return true;
  }
  if (h.startsWith('169.254.') || h.startsWith('fe80:') || h.startsWith('0.')) {
    return true;
  }
  return false;
}

function isPrivateIp(host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  const kind = isIP(h);
  if (kind === 4) {
    const parts = h.split('.').map(Number);
    if (parts[0] === 10 || parts[0] === 127) return true;
    if (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) return true;
    if (parts[0] === 192 && parts[1] === 168) return true;
  }
  if (kind === 6) {
    if (h === '::1' || h.startsWith('fc') || h.startsWith('fd') || h.startsWith('fe80:')) return true;
  }
  return false;
}

export function validateOutboundHttpUrl(rawUrl: string, opts: SsrfValidationOptions = {}): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.includes('*')) {
    throw new Error('URL is empty or contains wildcards');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL syntax');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// URLs are permitted');
  }
  if (parsed.username || parsed.password) {
    throw new Error('URLs must not embed credentials');
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!hostname || isBlockedMetadataOrSpecialIp(hostname)) {
    throw new Error('Blocked metadata or special-use address');
  }
  const loopback = isLoopbackHostname(hostname);
  if (opts.requireHttpsUnlessLoopback && parsed.protocol !== 'https:' && !loopback) {
    const allowInsecure = (process.env.ALLOW_INSECURE_OIDC || '').toLowerCase() === 'true';
    if (!allowInsecure) {
      throw new Error('HTTPS is required for non-loopback OIDC endpoints');
    }
  }
  const blockPrivate =
    opts.blockPrivateLan ?? (process.env.SSRF_BLOCK_PRIVATE || '').toLowerCase() === 'true';
  if (blockPrivate && isPrivateIp(hostname)) {
    throw new Error('Private/loopback addresses are blocked by SSRF policy');
  }
  return parsed;
}

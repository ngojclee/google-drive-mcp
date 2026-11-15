import { existsSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  type EncryptedEnvelope,
  type MasterKeyRing,
  generateRandomSecret,
  hashBreakGlassSecret,
  isBlankOrMaskedSecret,
  isEncryptedEnvelope,
  maskSecretParts,
  validateOutboundHttpUrl,
  verifyBreakGlassSecret,
} from './blueprintCrypto.js';
import { type StoredOidcOverride, defaultStoredOidcOverride } from './blueprintOidc.js';

export class CryptoBootError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CryptoBootError';
  }
}

export interface VaultApiKeyRecord {
  id: string;
  label: string;
  prefix: string;
  last4: string;
  key_hash: string;
  secret_enc?: EncryptedEnvelope | null;
  scopes: string[];
  status: 'active' | 'revoked';
  created_at: string;
  rotated_at?: string | null;
  revoked_at?: string | null;
  last_used_at?: string | null;
}

export interface PublicApiKeyView {
  id: string;
  label: string;
  prefix: string;
  last4: string;
  masked: string;
  scopes: string[];
  status: 'active' | 'revoked';
  copy_available: boolean;
  created_at: string;
  rotated_at?: string | null;
  revoked_at?: string | null;
  last_used_at?: string | null;
}

export interface HubConnectorRecord {
  id: string;
  name: string;
  kind: 'hub_primary' | 'peer';
  hub_url: string;
  upstream_endpoint: string;
  account_alias: string;
  status: 'active' | 'revoked';
  prefix: string;
  last4: string;
  key_hash: string;
  secret_enc?: EncryptedEnvelope | null;
  delegation_secret_enc?: EncryptedEnvelope | null;
  delegation_configured: boolean;
  created_at: string;
  updated_at: string;
  rotated_at?: string | null;
  revoked_at?: string | null;
}

export interface PublicConnectorView {
  id: string;
  name: string;
  kind: 'hub_primary' | 'peer';
  hub_url: string;
  upstream_endpoint: string;
  account_alias: string;
  status: 'active' | 'revoked';
  prefix: string;
  last4: string;
  masked: string;
  copy_available: boolean;
  delegation_configured: boolean;
  delegation_masked: string;
  created_at: string;
  updated_at: string;
  rotated_at?: string | null;
  revoked_at?: string | null;
}

export interface WorkspaceRuntimeSettings {
  workspace_label: string;
  default_gmail_mode: 'read' | 'drafts';
  default_theme: 'system' | 'light' | 'dark';
  public_base_url: string;
  updated_at?: string;
}

export interface AuditEntry {
  id: string;
  ts: string;
  actor: string;
  action: string;
  target: string;
  ip: string;
  detail?: string;
}

interface VaultState {
  version: 2;
  session_epoch: number;
  mgmt_override?: { version: 2; salt: string; hash: string; createdAt: string } | null;
  oidc: StoredOidcOverride;
  api_keys: VaultApiKeyRecord[];
  connectors: HubConnectorRecord[];
  settings: WorkspaceRuntimeSettings;
  audit_log: AuditEntry[];
}

export function resolveConfigDir(): string | null {
  const explicitDir = (process.env.LNC_CONFIG_DIR || process.env.CONFIG_DIR || '').trim();
  if (explicitDir) return explicitDir;
  if (process.env.DATA_DIR?.trim()) {
    return join(process.env.DATA_DIR.trim(), 'config');
  }
  if (process.env.MCP_ADMIN_KEY_STORE?.trim()) {
    return dirname(process.env.MCP_ADMIN_KEY_STORE.trim());
  }
  if (process.env.MCP_ADMIN_KEY_FILE?.trim()) {
    return dirname(process.env.MCP_ADMIN_KEY_FILE.trim());
  }
  if (process.env.GOOGLE_DRIVE_MCP_TOKEN_PATH?.trim()) {
    return dirname(process.env.GOOGLE_DRIVE_MCP_TOKEN_PATH.trim());
  }
  if (existsSync('/config')) {
    return '/config';
  }
  return null;
}

export function resolveVaultFilePath(configDir?: string | null): string | null {
  if (process.env.LNC_VAULT_FILE?.trim()) {
    return process.env.LNC_VAULT_FILE.trim();
  }
  const dir = configDir ?? resolveConfigDir();
  return dir ? join(dir, 'lnc-vault.json') : null;
}

function defaultSettings(): WorkspaceRuntimeSettings {
  return {
    workspace_label: 'Google Workspace MCP',
    default_gmail_mode: 'read',
    default_theme: 'system',
    public_base_url: (process.env.PUBLIC_BASE_URL || 'https://google-mcp.lengoc.me').trim().replace(/\/+$/, ''),
  };
}

export class BlueprintVault {
  private state: VaultState;
  private readonly filePath: string | null;
  private readonly ring: MasterKeyRing;

  constructor(ring: MasterKeyRing, filePath?: string | null) {
    this.ring = ring;
    this.filePath = filePath === undefined ? resolveVaultFilePath() : filePath;
    this.state = this.loadOrInit();
  }

  private createFreshState(): VaultState {
    const now = new Date().toISOString();
    const defaultKeyRaw = generateRandomSecret('gdm', 24);
    const keyMask = maskSecretParts(defaultKeyRaw);

    const hubTokenRaw = generateRandomSecret('gdm_hub', 24);
    const hubMask = maskSecretParts(hubTokenRaw);
    const delegationRaw = generateRandomSecret('gdm_dlg', 24);
    const defaultHubUrl = (process.env.BUSINESS_MCP_HUB_URL || 'https://business-mcp.lengoc.me')
      .trim()
      .replace(/\/+$/, '');
    const defaultAlias = (process.env.GOOGLE_CONNECTOR_ACCOUNT || 'default').trim() || 'default';

    return {
      version: 2,
      session_epoch: 1,
      mgmt_override: null,
      oidc: defaultStoredOidcOverride(),
      api_keys: [
        {
          id: 'key_' + randomBytes(6).toString('hex'),
          label: 'Default MCP Client Key',
          prefix: keyMask.prefix,
          last4: keyMask.last4,
          key_hash: this.ring.hashApiKey(defaultKeyRaw),
          secret_enc: this.ring.seal('apikey.secret', defaultKeyRaw),
          scopes: ['mcp:tools', 'mcp:read', 'mcp:write'],
          status: 'active',
          created_at: now,
          rotated_at: null,
          revoked_at: null,
          last_used_at: null,
        },
      ],
      connectors: [
        {
          id: 'business-mcp-hub',
          name: 'Business MCP Hub',
          kind: 'hub_primary',
          hub_url: defaultHubUrl,
          upstream_endpoint: '/mcp',
          account_alias: defaultAlias,
          status: 'active',
          prefix: hubMask.prefix,
          last4: hubMask.last4,
          key_hash: this.ring.hashApiKey(hubTokenRaw),
          secret_enc: this.ring.seal('connector.secret', hubTokenRaw),
          delegation_secret_enc: this.ring.seal('connector.delegation', delegationRaw),
          delegation_configured: true,
          created_at: now,
          updated_at: now,
          rotated_at: null,
          revoked_at: null,
        },
      ],
      settings: defaultSettings(),
      audit_log: [],
    };
  }

  private loadOrInit(): VaultState {
    if (!this.filePath || !existsSync(this.filePath)) {
      const fresh = this.createFreshState();
      this.persistIfPossible(fresh, false);
      return fresh;
    }

    let parsed: VaultState;
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8')) as VaultState;
    } catch (err) {
      throw new CryptoBootError(`Corrupt runtime vault JSON: ${(err as Error).message}`);
    }

    if (!parsed || typeof parsed !== 'object' || parsed.version !== 2) {
      throw new CryptoBootError('Unsupported runtime vault schema version');
    }

    let rotatedAny = false;

    const verifyAndRewrap = (aad: string, env: EncryptedEnvelope | null | undefined): {
      envelope: EncryptedEnvelope | null;
      plaintext: string | null;
    } => {
      if (!env) return { envelope: null, plaintext: null };
      if (!isEncryptedEnvelope(env)) {
        throw new CryptoBootError(`Malformed encrypted envelope for ${aad}`);
      }
      try {
        const opened = this.ring.openWithStatus(aad, env);
        if (opened.rotatedFromOld) {
          rotatedAny = true;
          return { envelope: this.ring.seal(aad, opened.plaintext), plaintext: opened.plaintext };
        }
        return { envelope: env, plaintext: opened.plaintext };
      } catch (err) {
        throw new CryptoBootError(`Failed to decrypt vault secret (${aad}): ${(err as Error).message}`);
      }
    };

    if (parsed.oidc?.client_secret_enc) {
      const res = verifyAndRewrap('oidc.client_secret', parsed.oidc.client_secret_enc);
      parsed.oidc.client_secret_enc = res.envelope;
    }

    parsed.api_keys = Array.isArray(parsed.api_keys) ? parsed.api_keys : [];
    for (const k of parsed.api_keys) {
      if (k.secret_enc) {
        const res = verifyAndRewrap('apikey.secret', k.secret_enc);
        k.secret_enc = res.envelope;
        if (res.plaintext !== null && rotatedAny) {
          k.key_hash = this.ring.hashApiKey(res.plaintext);
        }
      }
    }

    parsed.connectors = Array.isArray(parsed.connectors) ? parsed.connectors : [];
    for (const c of parsed.connectors) {
      if (c.secret_enc) {
        const res = verifyAndRewrap('connector.secret', c.secret_enc);
        c.secret_enc = res.envelope;
        if (res.plaintext !== null && rotatedAny) {
          c.key_hash = this.ring.hashApiKey(res.plaintext);
        }
      }
      if (c.delegation_secret_enc) {
        const res = verifyAndRewrap('connector.delegation', c.delegation_secret_enc);
        c.delegation_secret_enc = res.envelope;
      }
    }

    parsed.settings = { ...defaultSettings(), ...(parsed.settings ?? {}) };
    parsed.audit_log = Array.isArray(parsed.audit_log) ? parsed.audit_log.slice(0, 200) : [];
    parsed.session_epoch = Number.isFinite(parsed.session_epoch) && parsed.session_epoch >= 1 ? parsed.session_epoch : 1;

    if (rotatedAny) {
      this.persistIfPossible(parsed, true);
    }

    return parsed;
  }

  private persistIfPossible(state: VaultState = this.state, strict = false): void {
    if (!this.filePath) return;
    const dir = dirname(this.filePath);
    const tmp = `${this.filePath}.tmp-${randomBytes(8).toString('hex')}`;
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      writeFileSync(tmp, JSON.stringify(state, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
      renameSync(tmp, this.filePath);
    } catch (err) {
      try {
        if (existsSync(tmp)) unlinkSync(tmp);
      } catch {
        // ignore cleanup failure
      }
      if (strict) {
        throw err;
      }
    }
  }

  getSessionEpoch(): number {
    return this.state.session_epoch;
  }

  bumpSessionEpoch(): number {
    this.state.session_epoch += 1;
    this.persistIfPossible();
    return this.state.session_epoch;
  }

  hasMgmtOverride(): boolean {
    return Boolean(this.state.mgmt_override?.hash && this.state.mgmt_override?.salt);
  }

  getMgmtOverrideCreatedAt(): string | null {
    return this.state.mgmt_override?.createdAt ?? null;
  }

  verifyMgmtOverride(secret: string): boolean {
    if (!this.state.mgmt_override) return false;
    return verifyBreakGlassSecret(secret, this.state.mgmt_override);
  }

  setMgmtOverride(newSecret: string): void {
    this.state.mgmt_override = hashBreakGlassSecret(newSecret);
    this.state.session_epoch += 1;
    this.persistIfPossible(this.state, false);
  }

  getOidcOverride(): StoredOidcOverride {
    return this.state.oidc;
  }

  setOidcOverride(override: StoredOidcOverride): void {
    this.state.oidc = override;
    this.persistIfPossible();
  }

  resetOidcOverride(): void {
    this.state.oidc = defaultStoredOidcOverride();
    this.persistIfPossible();
  }

  pushAudit(entry: Omit<AuditEntry, 'id' | 'ts'>): AuditEntry {
    const record: AuditEntry = {
      id: 'aud_' + randomBytes(6).toString('hex'),
      ts: new Date().toISOString(),
      ...entry,
    };
    this.state.audit_log.unshift(record);
    if (this.state.audit_log.length > 200) {
      this.state.audit_log.length = 200;
    }
    this.persistIfPossible();
    return record;
  }

  listAudit(limit = 30): AuditEntry[] {
    return this.state.audit_log.slice(0, Math.max(1, Math.min(200, limit)));
  }

  private toPublicApiKey(k: VaultApiKeyRecord): PublicApiKeyView {
    const masked = k.prefix && k.last4 ? `${k.prefix}••••••••${k.last4}` : '••••••••';
    return {
      id: k.id,
      label: k.label,
      prefix: k.prefix,
      last4: k.last4,
      masked,
      scopes: k.scopes,
      status: k.status,
      copy_available: k.status === 'active' && isEncryptedEnvelope(k.secret_enc),
      created_at: k.created_at,
      rotated_at: k.rotated_at ?? null,
      revoked_at: k.revoked_at ?? null,
      last_used_at: k.last_used_at ?? null,
    };
  }

  listApiKeys(): PublicApiKeyView[] {
    return this.state.api_keys.map((k) => this.toPublicApiKey(k));
  }

  createApiKey(opts: { label: string; scopes?: string[]; legacyHashOnly?: boolean }): {
    item: PublicApiKeyView;
    secret: string;
  } {
    const label = opts.label.trim();
    if (!label || label.length > 80) {
      throw new Error('label_required');
    }
    const rawSecret = generateRandomSecret('gdm', 24);
    const mask = maskSecretParts(rawSecret);
    const now = new Date().toISOString();
    const scopes =
      Array.isArray(opts.scopes) && opts.scopes.length > 0
        ? opts.scopes.map((s) => String(s).trim()).filter(Boolean)
        : ['mcp:tools', 'mcp:read', 'mcp:write'];
    const rec: VaultApiKeyRecord = {
      id: 'key_' + randomBytes(6).toString('hex'),
      label,
      prefix: mask.prefix,
      last4: mask.last4,
      key_hash: this.ring.hashApiKey(rawSecret),
      secret_enc: opts.legacyHashOnly ? null : this.ring.seal('apikey.secret', rawSecret),
      scopes,
      status: 'active',
      created_at: now,
      rotated_at: null,
      revoked_at: null,
      last_used_at: null,
    };
    this.state.api_keys.unshift(rec);
    this.persistIfPossible();
    return { item: this.toPublicApiKey(rec), secret: rawSecret };
  }

  copyApiKey(id: string): { status: 200; secret: string; item: PublicApiKeyView } | { status: 404 | 409 | 410; error: string; message: string } {
    const rec = this.state.api_keys.find((k) => k.id === id);
    if (!rec) {
      return { status: 404, error: 'key_not_found', message: 'API key not found.' };
    }
    if (rec.status !== 'active') {
      return { status: 409, error: 'key_revoked', message: 'Revoked keys cannot be copied. Rotate to issue a new active secret.' };
    }
    if (!isEncryptedEnvelope(rec.secret_enc)) {
      return {
        status: 410,
        error: 'legacy_key_not_recoverable',
        message: 'Legacy hash-only key cannot be recovered. Click Rotate to generate a vault-encrypted key.',
      };
    }
    const secret = this.ring.open('apikey.secret', rec.secret_enc);
    return { status: 200, secret, item: this.toPublicApiKey(rec) };
  }

  rotateApiKey(id: string): { item: PublicApiKeyView; secret: string } | null {
    const rec = this.state.api_keys.find((k) => k.id === id);
    if (!rec) return null;
    const rawSecret = generateRandomSecret('gdm', 24);
    const mask = maskSecretParts(rawSecret);
    rec.prefix = mask.prefix;
    rec.last4 = mask.last4;
    rec.key_hash = this.ring.hashApiKey(rawSecret);
    rec.secret_enc = this.ring.seal('apikey.secret', rawSecret);
    rec.status = 'active';
    rec.revoked_at = null;
    rec.rotated_at = new Date().toISOString();
    this.persistIfPossible();
    return { item: this.toPublicApiKey(rec), secret: rawSecret };
  }

  revokeApiKey(id: string): PublicApiKeyView | null {
    const rec = this.state.api_keys.find((k) => k.id === id);
    if (!rec) return null;
    rec.status = 'revoked';
    rec.revoked_at = new Date().toISOString();
    this.persistIfPossible();
    return this.toPublicApiKey(rec);
  }

  deleteApiKey(id: string): boolean {
    const idx = this.state.api_keys.findIndex((k) => k.id === id);
    if (idx < 0) return false;
    this.state.api_keys.splice(idx, 1);
    this.persistIfPossible();
    return true;
  }

  verifyMcpBearer(rawToken: string): boolean {
    if (!rawToken || rawToken.length < 16) return false;
    for (const k of this.state.api_keys) {
      if (k.status === 'active' && this.ring.verifyApiKeyHash(rawToken, k.key_hash)) {
        k.last_used_at = new Date().toISOString();
        return true;
      }
    }
    for (const c of this.state.connectors) {
      if (c.status === 'active' && this.ring.verifyApiKeyHash(rawToken, c.key_hash)) {
        return true;
      }
    }
    return false;
  }

  private toPublicConnector(c: HubConnectorRecord): PublicConnectorView {
    const masked = c.prefix && c.last4 ? `${c.prefix}••••••••${c.last4}` : '••••••••';
    return {
      id: c.id,
      name: c.name,
      kind: c.kind,
      hub_url: c.hub_url,
      upstream_endpoint: c.upstream_endpoint,
      account_alias: c.account_alias,
      status: c.status,
      prefix: c.prefix,
      last4: c.last4,
      masked,
      copy_available: c.status === 'active' && isEncryptedEnvelope(c.secret_enc),
      delegation_configured: Boolean(c.delegation_configured && isEncryptedEnvelope(c.delegation_secret_enc)),
      delegation_masked: c.delegation_configured ? '••••••••' : '',
      created_at: c.created_at,
      updated_at: c.updated_at,
      rotated_at: c.rotated_at ?? null,
      revoked_at: c.revoked_at ?? null,
    };
  }

  listConnectors(): PublicConnectorView[] {
    return this.state.connectors.map((c) => this.toPublicConnector(c));
  }

  createOrUpdateConnector(payload: {
    id?: string;
    name?: string;
    hub_url?: string;
    account_alias?: string;
    delegation_secret?: string;
  }): { item: PublicConnectorView; secret?: string; created: boolean } {
    const now = new Date().toISOString();
    const targetId = payload.id?.trim();
    const existing = targetId ? this.state.connectors.find((c) => c.id === targetId) : undefined;

    const rawHubUrl = (payload.hub_url ?? existing?.hub_url ?? 'https://business-mcp.lengoc.me').trim().replace(/\/+$/, '');
    validateOutboundHttpUrl(rawHubUrl, { requireHttpsUnlessLoopback: false });

    const name = (payload.name ?? existing?.name ?? 'Business MCP Hub').trim();
    if (!name || name.length > 80) {
      throw new Error('connector_name_required');
    }
    const accountAlias = (payload.account_alias ?? existing?.account_alias ?? 'default').trim() || 'default';

    if (existing) {
      existing.name = name;
      existing.hub_url = rawHubUrl;
      existing.account_alias = accountAlias;
      if (!isBlankOrMaskedSecret(payload.delegation_secret)) {
        existing.delegation_secret_enc = this.ring.seal('connector.delegation', String(payload.delegation_secret).trim());
        existing.delegation_configured = true;
      }
      existing.updated_at = now;
      this.persistIfPossible();
      return { item: this.toPublicConnector(existing), created: false };
    }

    const secret = generateRandomSecret('gdm_hub', 24);
    const mask = maskSecretParts(secret);
    const delegationPlain = !isBlankOrMaskedSecret(payload.delegation_secret)
      ? String(payload.delegation_secret).trim()
      : generateRandomSecret('gdm_dlg', 24);
    const rec: HubConnectorRecord = {
      id: 'conn_' + randomBytes(5).toString('hex'),
      name,
      kind: 'peer',
      hub_url: rawHubUrl,
      upstream_endpoint: '/mcp',
      account_alias: accountAlias,
      status: 'active',
      prefix: mask.prefix,
      last4: mask.last4,
      key_hash: this.ring.hashApiKey(secret),
      secret_enc: this.ring.seal('connector.secret', secret),
      delegation_secret_enc: this.ring.seal('connector.delegation', delegationPlain),
      delegation_configured: true,
      created_at: now,
      updated_at: now,
      rotated_at: null,
      revoked_at: null,
    };
    this.state.connectors.push(rec);
    this.persistIfPossible();
    return { item: this.toPublicConnector(rec), secret, created: true };
  }

  copyConnectorSecret(
    id: string,
    field: 'pairing' | 'delegation' = 'pairing',
  ): { status: 200; secret: string; item: PublicConnectorView } | { status: 404 | 409 | 410; error: string; message: string } {
    const rec = this.state.connectors.find((c) => c.id === id);
    if (!rec) {
      return { status: 404, error: 'connector_not_found', message: 'Connector not found.' };
    }
    if (rec.status !== 'active') {
      return { status: 409, error: 'connector_revoked', message: 'Connector is revoked. Rotate to re-activate.' };
    }
    const env = field === 'delegation' ? rec.delegation_secret_enc : rec.secret_enc;
    const aad = field === 'delegation' ? 'connector.delegation' : 'connector.secret';
    if (!isEncryptedEnvelope(env)) {
      return { status: 410, error: 'secret_not_recoverable', message: 'Secret is not stored in vault. Rotate to generate a new secret.' };
    }
    return { status: 200, secret: this.ring.open(aad, env), item: this.toPublicConnector(rec) };
  }

  rotateConnector(id: string): { item: PublicConnectorView; secret: string; delegation_secret: string } | null {
    const rec = this.state.connectors.find((c) => c.id === id);
    if (!rec) return null;
    const secret = generateRandomSecret('gdm_hub', 24);
    const delegationSecret = generateRandomSecret('gdm_dlg', 24);
    const mask = maskSecretParts(secret);
    const now = new Date().toISOString();
    rec.prefix = mask.prefix;
    rec.last4 = mask.last4;
    rec.key_hash = this.ring.hashApiKey(secret);
    rec.secret_enc = this.ring.seal('connector.secret', secret);
    rec.delegation_secret_enc = this.ring.seal('connector.delegation', delegationSecret);
    rec.delegation_configured = true;
    rec.status = 'active';
    rec.revoked_at = null;
    rec.rotated_at = now;
    rec.updated_at = now;
    this.persistIfPossible();
    return { item: this.toPublicConnector(rec), secret, delegation_secret: delegationSecret };
  }

  revokeConnector(id: string): PublicConnectorView | null {
    const rec = this.state.connectors.find((c) => c.id === id);
    if (!rec) return null;
    const now = new Date().toISOString();
    rec.status = 'revoked';
    rec.revoked_at = now;
    rec.updated_at = now;
    this.persistIfPossible();
    return this.toPublicConnector(rec);
  }

  deleteConnector(id: string): { deleted: boolean; resetPrimary?: PublicConnectorView } {
    const idx = this.state.connectors.findIndex((c) => c.id === id);
    if (idx < 0) return { deleted: false };
    const target = this.state.connectors[idx];
    if (target.kind === 'hub_primary') {
      // Removing the primary Business MCP Hub pairing resets it cleanly to fresh revoked state without losing the Rule T1 Hub card
      const now = new Date().toISOString();
      target.status = 'revoked';
      target.revoked_at = now;
      target.updated_at = now;
      target.secret_enc = null;
      target.delegation_secret_enc = null;
      target.delegation_configured = false;
      this.persistIfPossible();
      return { deleted: true, resetPrimary: this.toPublicConnector(target) };
    }
    this.state.connectors.splice(idx, 1);
    this.persistIfPossible();
    return { deleted: true };
  }

  getConnector(id: string): PublicConnectorView | null {
    const rec = this.state.connectors.find((c) => c.id === id);
    return rec ? this.toPublicConnector(rec) : null;
  }

  getSettings(): WorkspaceRuntimeSettings {
    return { ...this.state.settings };
  }

  updateSettings(patch: Record<string, unknown>): WorkspaceRuntimeSettings {
    const next = { ...this.state.settings };
    if (typeof patch.workspace_label === 'string' && patch.workspace_label.trim()) {
      next.workspace_label = patch.workspace_label.trim().slice(0, 80);
    }
    if (patch.default_gmail_mode === 'read' || patch.default_gmail_mode === 'drafts') {
      next.default_gmail_mode = patch.default_gmail_mode;
    }
    if (patch.default_theme === 'system' || patch.default_theme === 'light' || patch.default_theme === 'dark') {
      next.default_theme = patch.default_theme;
    }
    if (typeof patch.public_base_url === 'string' && patch.public_base_url.trim()) {
      const cleaned = patch.public_base_url.trim().replace(/\/+$/, '');
      validateOutboundHttpUrl(cleaned, { requireHttpsUnlessLoopback: false });
      next.public_base_url = cleaned;
    }
    next.updated_at = new Date().toISOString();
    this.state.settings = next;
    this.persistIfPossible();
    return { ...next };
  }
}

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { createHash, generateKeyPairSync, randomBytes, sign as cryptoSign } from 'node:crypto';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { mountAdmin, validDesktopCredentials } from '../src/admin.js';
import { MasterKeyRing } from '../src/blueprintCrypto.js';
import { BlueprintVault, CryptoBootError } from '../src/blueprintVault.js';
import type { AuthSystem } from '../src/auth.js';

test('admin denies MCP bearer, rejects cross-origin login, authenticates cookie without secret disclosure', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-admin-'));
  const old = process.env.MCP_ADMIN_KEY_FILE;
  const key = 'admin-test-secret-'.repeat(4);
  process.env.MCP_ADMIN_KEY_FILE = join(dir, 'admin-key');
  await writeFile(process.env.MCP_ADMIN_KEY_FILE, key);
  const app = express();
  let unavailable = true;
  mountAdmin(app, {
    getSystem: async () => {
      if (unavailable) throw new Error('test unavailable');
      return {
        store: {
          list: () => [
            {
              alias: 'default',
              email: 'demo@example.com',
              scope: 'gmail.readonly',
              refreshToken: 'never-return-this-token',
              expiryDate: 1,
            },
          ],
          getDefault: () => 'default',
          getFilePath: () => join(dir, 'tokens.json'),
        },
      } as unknown as AuthSystem;
    },
    startConsent: async () => {
      throw new Error('not called');
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const address = server.address() as { port: number };
  const url = `http://127.0.0.1:${address.port}`;
  try {
    const queryBlocked = await fetch(`${url}/admin/status?token=leaked-123`);
    assert.equal(queryBlocked.status, 400);

    const unauthAdminPage = await fetch(`${url}/admin/`, { redirect: 'manual' });
    assert.equal(unauthAdminPage.status, 303);
    assert.equal(unauthAdminPage.headers.get('location'), '/login.html');

    const denied = await fetch(`${url}/admin/status`, { headers: { Authorization: `Bearer ${key}` } });
    assert.equal(denied.status, 401);
    const cross = await fetch(`${url}/admin/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: 'http://attacker.invalid',
        'X-Admin-Request': '1',
      },
      body: JSON.stringify({ key }),
    });
    assert.equal(cross.status, 403);
    const login = await fetch(`${url}/admin/login`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: url,
        'X-Admin-Request': '1',
      },
      body: JSON.stringify({ key }),
    });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie')!;
    assert.match(cookie, /HttpOnly/);
    assert.match(cookie, /SameSite=Lax/);
    const cookiePair = cookie.split(';')[0];
    const status = await fetch(`${url}/admin/status`, { headers: { Cookie: cookiePair } });
    assert.equal(status.status, 503);
    assert.equal(await status.text(), '{"error":"account_store_unavailable"}');
    unavailable = false;
    const ok = await fetch(`${url}/admin/status`, { headers: { Cookie: cookiePair } });
    const payload = await ok.text();
    assert.equal(ok.status, 200);
    assert.equal(payload.includes('never-return-this-token'), false);
    assert.equal(payload.includes(key), false);
    assert.equal(JSON.parse(payload).access.management.source, 'file');
    assert.equal(JSON.parse(payload).accounts[0].hasRefreshToken, true);
    const html = await (await fetch(`${url}/admin/`, { headers: { Cookie: cookiePair } })).text();
    for (const tab of ['accounts', 'oauth', 'api-keys', 'llm-providers', 'mcp-connectors', 'settings']) {
      assert.ok(html.includes(`data-page="${tab}"`), `missing tab ${tab}`);
    }
    assert.equal(html.includes('<select'), false);
    assert.equal(html.includes('<datalist'), false);
    assert.equal(html.includes('10.21.4.101'), false);
    assert.equal(
      validDesktopCredentials({ installed: { client_id: 'x.apps.googleusercontent.com', client_secret: 'test' } }),
      true,
    );
    assert.equal(validDesktopCredentials({ web: { client_id: 'x' } }), false);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (old === undefined) delete process.env.MCP_ADMIN_KEY_FILE;
    else process.env.MCP_ADMIN_KEY_FILE = old;
    await rm(dir, { recursive: true, force: true });
  }
});

test('runtime rotation signs out sessions and rejects old bootstrap after restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-rotate-'));
  const names = ['MCP_ADMIN_KEY_FILE', 'MCP_ADMIN_BOOTSTRAP_KEY', 'MCP_ADMIN_KEY_STORE'];
  const old = names.map((n) => process.env[n]);
  delete process.env.MCP_ADMIN_KEY_FILE;
  process.env.MCP_ADMIN_BOOTSTRAP_KEY = 'bootstrap-'.repeat(6);
  process.env.MCP_ADMIN_KEY_STORE = join(dir, 'key.json');
  const app = express();
  mountAdmin(app, {
    getSystem: async () => {
      throw new Error('unused');
    },
    startConsent: async () => {
      throw new Error('unused');
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  const post = (path: string, body: unknown, cookie = '') =>
    fetch(url + '/admin/' + path, {
      method: 'POST',
      headers: { Origin: url, 'X-Admin-Request': '1', 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify(body),
    });
  try {
    const login = await post('login', { key: process.env.MCP_ADMIN_BOOTSTRAP_KEY });
    assert.equal(login.status, 200);
    const cookie = login.headers.get('set-cookie')!.split(';')[0];
    const replacementKey = 'replacement-'.repeat(6);
    assert.equal((await post('management/rotate', { currentKey: 'wrong', replacementKey }, cookie)).status, 403);
    assert.equal(
      (await post('management/rotate', { currentKey: process.env.MCP_ADMIN_BOOTSTRAP_KEY, replacementKey }, cookie))
        .status,
      200,
    );
    assert.equal((await fetch(url + '/admin/status', { headers: { Cookie: cookie } })).status, 401);
    assert.equal((await post('login', { key: process.env.MCP_ADMIN_BOOTSTRAP_KEY })).status, 401);
    assert.equal((await post('login', { key: replacementKey })).status, 200);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    names.forEach((n, i) => {
      if (old[i] === undefined) delete process.env[n];
      else process.env[n] = old[i];
    });
    await rm(dir, { recursive: true, force: true });
  }
});

test('Blueprint v3.0: CSRF, OIDC PKCE S256 cfg_or_env hot-reload, vault API keys, connectors, and master key rotation', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'workspace-bp3-'));
  const savedEnv: Record<string, string | undefined> = {};
  const envKeys = [
    'LNC_CONFIG_DIR',
    'LNC_MASTER_KEY',
    'LNC_MASTER_KEY_OLD',
    'MANAGEMENT_KEY',
    'MCP_ADMIN_KEY_FILE',
    'MCP_ADMIN_BOOTSTRAP_KEY',
    'MCP_ADMIN_KEY_STORE',
    'OIDC_ENABLED',
    'OIDC_ISSUER_URL',
    'OIDC_CLIENT_ID',
  ];
  for (const k of envKeys) savedEnv[k] = process.env[k];

  // Stand up local mock RS256 OIDC IdP
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = { ...(publicKey.export({ format: 'jwk' }) as Record<string, unknown>), kid: 'mock-kid-1', alg: 'RS256', use: 'sig' };
  let nextSub = 'sub-louis';
  let nextUsername = 'louis';
  const authCodes = new Map<string, { nonce: string; codeChallenge: string; clientId: string; redirectUri: string }>();

  const idpServer = http.createServer((req, res) => {
    const reqUrl = new URL(req.url || '/', `http://${req.headers.host}`);
    const base = `http://${req.headers.host}`;
    if (reqUrl.pathname === '/realms/lengoc/.well-known/openid-configuration') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          issuer: `${base}/realms/lengoc`,
          authorization_endpoint: `${base}/realms/lengoc/protocol/openid-connect/auth`,
          token_endpoint: `${base}/realms/lengoc/protocol/openid-connect/token`,
          jwks_uri: `${base}/realms/lengoc/protocol/openid-connect/certs`,
          code_challenge_methods_supported: ['S256'],
        }),
      );
      return;
    }
    if (reqUrl.pathname === '/realms/lengoc/protocol/openid-connect/certs') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ keys: [jwk] }));
      return;
    }
    if (reqUrl.pathname === '/realms/lengoc/protocol/openid-connect/auth') {
      const code = 'code_' + randomBytes(8).toString('hex');
      authCodes.set(code, {
        nonce: reqUrl.searchParams.get('nonce') || '',
        codeChallenge: reqUrl.searchParams.get('code_challenge') || '',
        clientId: reqUrl.searchParams.get('client_id') || '',
        redirectUri: reqUrl.searchParams.get('redirect_uri') || '',
      });
      const redirectUri = new URL(reqUrl.searchParams.get('redirect_uri')!);
      redirectUri.searchParams.set('code', code);
      redirectUri.searchParams.set('state', reqUrl.searchParams.get('state') || '');
      res.writeHead(302, { Location: redirectUri.toString() });
      res.end();
      return;
    }
    if (reqUrl.pathname === '/realms/lengoc/protocol/openid-connect/token' && req.method === 'POST') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const form = new URLSearchParams(raw);
        const code = form.get('code') || '';
        const verifier = form.get('code_verifier') || '';
        const stored = authCodes.get(code);
        authCodes.delete(code);
        if (!stored) {
          res.writeHead(400).end('bad_code');
          return;
        }
        const computedChallenge = createHash('sha256').update(verifier, 'utf8').digest('base64url');
        if (computedChallenge !== stored.codeChallenge) {
          res.writeHead(400).end('pkce_mismatch');
          return;
        }
        const headerB64 = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT', kid: 'mock-kid-1' })).toString('base64url');
        const now = Math.floor(Date.now() / 1000);
        const payloadB64 = Buffer.from(
          JSON.stringify({
            iss: `${base}/realms/lengoc`,
            sub: nextSub,
            aud: stored.clientId,
            azp: stored.clientId,
            preferred_username: nextUsername,
            email: `${nextUsername}@lengoc.me`,
            nonce: stored.nonce,
            iat: now,
            exp: now + 300,
          }),
        ).toString('base64url');
        const sig = cryptoSign('RSA-SHA256', Buffer.from(`${headerB64}.${payloadB64}`), privateKey).toString('base64url');
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ access_token: 'mock-at', id_token: `${headerB64}.${payloadB64}.${sig}` }));
      });
      return;
    }
    res.writeHead(404).end();
  });

  await new Promise<void>((r) => idpServer.listen(0, '127.0.0.1', r));
  const idpPort = (idpServer.address() as { port: number }).port;
  const issuerUrl = `http://127.0.0.1:${idpPort}/realms/lengoc`;

  const masterV1 = randomBytes(32).toString('hex');
  const masterV2 = randomBytes(32).toString('hex');

  delete process.env.MCP_ADMIN_KEY_FILE;
  delete process.env.MCP_ADMIN_BOOTSTRAP_KEY;
  delete process.env.MCP_ADMIN_KEY_STORE;
  process.env.LNC_CONFIG_DIR = dir;
  process.env.LNC_MASTER_KEY = masterV1;
  delete process.env.LNC_MASTER_KEY_OLD;
  process.env.MANAGEMENT_KEY = 'mgmt-recovery-key-v3-test';

  const app = express();
  const handle = mountAdmin(app, {
    getSystem: async () => {
      throw new Error('unconfigured_workspace');
    },
    startConsent: async () => {
      throw new Error('unused');
    },
  });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  const appUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

  try {
    // 1. GET /api/auth/logout -> 405 Method Not Allowed
    const getLogout = await fetch(`${appUrl}/api/auth/logout`);
    assert.equal(getLogout.status, 405);
    assert.equal(getLogout.headers.get('allow'), 'POST');

    // 2. Break-glass login via /api/auth/login
    const loginRes = await fetch(`${appUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: appUrl, 'X-Admin-Request': '1' },
      body: JSON.stringify({ key: process.env.MANAGEMENT_KEY }),
    });
    assert.equal(loginRes.status, 200);
    const cookie = loginRes.headers.get('set-cookie')!.split(';')[0];
    const loginBody = (await loginRes.json()) as { csrf_token: string };
    assert.ok(loginBody.csrf_token);

    // 3. Forged CSRF & spoofed X-Forwarded-Host rejected with 403
    const badCsrf = await fetch(`${appUrl}/api/admin/api-keys`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': 'forged-token',
      },
      body: JSON.stringify({ label: 'Should Fail' }),
    });
    assert.equal(badCsrf.status, 403);

    const spoofedHost = await fetch(`${appUrl}/api/admin/api-keys`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: 'http://evil.attacker.invalid',
        'X-Forwarded-Host': 'evil.attacker.invalid',
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({ label: 'Should Fail Spoof' }),
    });
    assert.equal(spoofedHost.status, 403);

    // 4. Vault API Keys lifecycle (Create -> Copy -> MCP verify -> Revoke -> Rotate -> Legacy 410 -> Delete)
    const createKeyRes = await fetch(`${appUrl}/api/admin/api-keys`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({ label: 'Unit Test Key' }),
    });
    assert.equal(createKeyRes.status, 201);
    const createdKey = (await createKeyRes.json()) as { item: { id: string }; secret: string };
    assert.equal(handle.verifyMcpBearer(createdKey.secret), true);

    const copyKeyRes = await fetch(`${appUrl}/api/admin/api-keys/${createdKey.item.id}/copy`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: appUrl, 'X-CSRF-Token': loginBody.csrf_token },
    });
    assert.equal(copyKeyRes.status, 200);
    assert.equal(((await copyKeyRes.json()) as { secret: string }).secret, createdKey.secret);

    const revokeRes = await fetch(`${appUrl}/api/admin/api-keys/${createdKey.item.id}/revoke`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: appUrl, 'X-CSRF-Token': loginBody.csrf_token },
    });
    assert.equal(revokeRes.status, 200);
    assert.equal(handle.verifyMcpBearer(createdKey.secret), false);

    // Legacy hash-only key returns 410 on copy until rotated
    const legacyRes = await fetch(`${appUrl}/api/admin/api-keys`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({ label: 'Legacy Hash Key', legacy_hash_only: true }),
    });
    const legacyKey = (await legacyRes.json()) as { item: { id: string; copy_available: boolean } };
    assert.equal(legacyKey.item.copy_available, false);
    const legacyCopy = await fetch(`${appUrl}/api/admin/api-keys/${legacyKey.item.id}/copy`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: appUrl, 'X-CSRF-Token': loginBody.csrf_token },
    });
    assert.equal(legacyCopy.status, 410);

    const legacyRotate = await fetch(`${appUrl}/api/admin/api-keys/${legacyKey.item.id}/rotate`, {
      method: 'POST',
      headers: { Cookie: cookie, Origin: appUrl, 'X-CSRF-Token': loginBody.csrf_token },
    });
    assert.equal(legacyRotate.status, 200);
    const rotatedBody = (await legacyRotate.json()) as { item: { copy_available: boolean }; secret: string };
    assert.equal(rotatedBody.item.copy_available, true);
    assert.equal(handle.verifyMcpBearer(rotatedBody.secret), true);

    // 5. Editable cfg_or_env OIDC: SSRF + wildcard validation, omitBlankSecrets, Test Discovery, live PKCE S256 login
    const wildcardReject = await fetch(`${appUrl}/api/admin/oidc`, {
      method: 'PUT',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({ enabled: true, issuer_url: issuerUrl, client_id: 'gdm-live', allowed_users: '*' }),
    });
    assert.equal(wildcardReject.status, 400);

    const ssrfReject = await fetch(`${appUrl}/api/admin/oidc/test`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({ issuer_url: 'http://169.254.169.254/latest/meta-data' }),
    });
    assert.equal(ssrfReject.status, 400);

    const saveOidc = await fetch(`${appUrl}/api/admin/oidc`, {
      method: 'PUT',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({
        enabled: true,
        issuer_url: issuerUrl,
        client_id: 'google-drive-mcp-live',
        client_secret: 'super-confidential-oidc-secret',
        redirect_uri: `${appUrl}/api/auth/oidc/callback`,
        allowed_users: 'louis',
      }),
    });
    assert.equal(saveOidc.status, 200);
    const savedView = (await saveOidc.json()) as {
      source: string;
      client_id: string;
      client_secret_configured: boolean;
      client_secret_masked: string;
    };
    assert.equal(savedView.source, 'runtime');
    assert.equal(savedView.client_id, 'google-drive-mcp-live');
    assert.equal(savedView.client_secret_configured, true);
    assert.equal(savedView.client_secret_masked, '••••••••');

    // Blank client_secret preserves existing encrypted secret (omitBlankSecrets)
    const saveBlankSecret = await fetch(`${appUrl}/api/admin/oidc`, {
      method: 'PUT',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({
        enabled: true,
        issuer_url: issuerUrl,
        client_id: 'google-drive-mcp-live',
        client_secret: '',
        redirect_uri: `${appUrl}/api/auth/oidc/callback`,
        allowed_users: 'louis',
      }),
    });
    assert.equal(saveBlankSecret.status, 200);
    assert.equal(((await saveBlankSecret.json()) as { client_secret_configured: boolean }).client_secret_configured, true);

    const testOidc = await fetch(`${appUrl}/api/admin/oidc/test`, {
      method: 'POST',
      headers: {
        Cookie: cookie,
        Origin: appUrl,
        'Content-Type': 'application/json',
        'X-CSRF-Token': loginBody.csrf_token,
      },
      body: JSON.stringify({}),
    });
    assert.equal(testOidc.status, 200);
    const probeJson = (await testOidc.json()) as { ok: boolean; pkce_s256: boolean; jwks_keys: number };
    assert.equal(probeJson.ok, true);
    assert.equal(probeJson.pkce_s256, true);
    assert.equal(probeJson.jwks_keys, 1);

    // Live PKCE S256 login roundtrip (without server restart!)
    const startOidc = await fetch(`${appUrl}/api/auth/oidc/login`, { redirect: 'manual' });
    assert.equal(startOidc.status, 302);
    const authRedirect = new URL(startOidc.headers.get('location')!);
    assert.equal(authRedirect.searchParams.get('client_id'), 'google-drive-mcp-live');
    assert.equal(authRedirect.searchParams.get('code_challenge_method'), 'S256');
    const txCookie = startOidc.headers.get('set-cookie')!.split(';')[0];

    const idpStep = await fetch(authRedirect.toString(), { redirect: 'manual' });
    assert.equal(idpStep.status, 302);
    const cbUrl = idpStep.headers.get('location')!;

    nextUsername = 'intruder';
    nextSub = 'sub-intruder';
    const deniedCb = await fetch(cbUrl, { headers: { Cookie: txCookie }, redirect: 'manual' });
    assert.equal(deniedCb.status, 303);
    assert.match(deniedCb.headers.get('location')!, /oidc_user_not_allowed/);

    // Allowed user roundtrip
    const startOidc2 = await fetch(`${appUrl}/api/auth/oidc/login`, { redirect: 'manual' });
    const txCookie2 = startOidc2.headers.get('set-cookie')!.split(';')[0];
    const idpStep2 = await fetch(startOidc2.headers.get('location')!, { redirect: 'manual' });
    nextUsername = 'louis';
    nextSub = 'sub-louis';
    const allowedCb = await fetch(idpStep2.headers.get('location')!, {
      headers: { Cookie: txCookie2 },
      redirect: 'manual',
    });
    assert.equal(allowedCb.status, 303);
    assert.equal(allowedCb.headers.get('location'), '/admin');
    const oidcSessionCookie = allowedCb.headers
      .getSetCookie()
      .find((c) => c.startsWith('workspace_admin='))!
      .split(';')[0];

    const sessRes = await fetch(`${appUrl}/api/auth/session`, { headers: { Cookie: oidcSessionCookie } });
    const sessJson = (await sessRes.json()) as { authenticated: boolean; user: string; auth_method: string };
    assert.equal(sessJson.authenticated, true);
    assert.equal(sessJson.user, 'louis');
    assert.equal(sessJson.auth_method, 'oidc');

    // Verify on-disk vault JSON never stores plaintext secrets
    const vaultRaw = await readFile(join(dir, 'lnc-vault.json'), 'utf8');
    assert.equal(vaultRaw.includes('super-confidential-oidc-secret'), false);
    assert.equal(vaultRaw.includes(rotatedBody.secret), false);
    assert.ok(vaultRaw.includes('"$enc": 1'));

    // 6. Master key rotation (LNC_MASTER_KEY_OLD -> LNC_MASTER_KEY) re-wraps vault & fails closed on wrong key
    process.env.LNC_MASTER_KEY = masterV2;
    process.env.LNC_MASTER_KEY_OLD = masterV1;
    const rotatedRing = MasterKeyRing.fromEnvironment(dir);
    const rotatedVault = new BlueprintVault(rotatedRing, join(dir, 'lnc-vault.json'));
    assert.equal(rotatedVault.verifyMcpBearer(rotatedBody.secret), true);

    // Now drop LNC_MASTER_KEY_OLD — re-wrapped vault opens cleanly under masterV2 alone!
    delete process.env.LNC_MASTER_KEY_OLD;
    const v2OnlyRing = MasterKeyRing.fromEnvironment(dir);
    const v2OnlyVault = new BlueprintVault(v2OnlyRing, join(dir, 'lnc-vault.json'));
    assert.equal(v2OnlyVault.verifyMcpBearer(rotatedBody.secret), true);

    // Wrong master key fails closed with CryptoBootError
    process.env.LNC_MASTER_KEY = randomBytes(32).toString('hex');
    const wrongRing = MasterKeyRing.fromEnvironment(dir);
    assert.throws(() => new BlueprintVault(wrongRing, join(dir, 'lnc-vault.json')), CryptoBootError);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((r) => server.close(() => r()));
    idpServer.closeAllConnections();
    await new Promise<void>((r) => idpServer.close(() => r()));
    for (const k of envKeys) {
      if (savedEnv[k] === undefined) delete process.env[k];
      else process.env[k] = savedEnv[k];
    }
    await rm(dir, { recursive: true, force: true });
  }
});

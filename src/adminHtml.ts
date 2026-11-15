export const loginCss = String.raw`:root {
  color-scheme: light;
  --bg: #f5f7f8;
  --card: #ffffff;
  --border: #d9e0e3;
  --text: #1c2426;
  --muted: #5d6a6e;
  --accent: #0f766e;
  --accent-hover: #0d655e;
  --accent-subtle: #e6f4f1;
  --danger-bg: #fef2f2;
  --danger-border: #fecaca;
  --danger-text: #b91c1c;
  --shadow: 0 12px 32px rgba(15, 23, 42, 0.08);
}
[data-theme="dark"] {
  color-scheme: dark;
  --bg: #121617;
  --card: #1b2123;
  --border: #2f393c;
  --text: #e7eeef;
  --muted: #98a6aa;
  --accent: #2dd4bf;
  --accent-hover: #5eead4;
  --accent-subtle: #193532;
  --danger-bg: #2c1618;
  --danger-border: #5c262b;
  --danger-text: #fca5a5;
  --shadow: 0 16px 40px rgba(0, 0, 0, 0.36);
}
* {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  min-height: 100%;
  background: var(--bg);
  color: var(--text);
  font: 14px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
.login-shell {
  min-height: 100vh;
  display: grid;
  place-items: center;
  padding: 24px 16px;
}
.login-card {
  width: min(420px, calc(100vw - 32px));
  background: var(--card);
  border: 1px solid var(--border);
  border-radius: 14px;
  box-shadow: var(--shadow);
  padding: 28px;
}
.login-brand {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 22px;
}
.login-brand img {
  width: 38px;
  height: 38px;
  border-radius: 9px;
  flex-shrink: 0;
}
.login-brand h1 {
  font-size: 18px;
  font-weight: 650;
  margin: 0;
  line-height: 1.25;
}
.login-brand p {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--muted);
}
.sso-section {
  display: grid;
  gap: 12px;
  margin-bottom: 18px;
}
.btn-sso {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  min-height: 42px;
  padding: 10px 16px;
  border-radius: 10px;
  background: var(--accent);
  color: #ffffff;
  font-weight: 600;
  font-size: 14px;
  text-decoration: none;
  border: 1px solid var(--accent);
  cursor: pointer;
  transition: background 0.15s ease;
}
[data-theme="dark"] .btn-sso {
  color: #0b1413;
}
.btn-sso:hover {
  background: var(--accent-hover);
}
.divider {
  display: flex;
  align-items: center;
  gap: 10px;
  color: var(--muted);
  font-size: 11px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  margin: 4px 0;
}
.divider::before,
.divider::after {
  content: "";
  flex: 1;
  height: 1px;
  background: var(--border);
}
.break-glass {
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 12px 14px;
  background: var(--bg);
}
.break-glass summary {
  cursor: pointer;
  font-size: 13px;
  font-weight: 500;
  color: var(--muted);
  user-select: none;
}
.break-glass[open] summary {
  color: var(--text);
  margin-bottom: 12px;
}
.login-form {
  display: grid;
  gap: 12px;
}
.login-form label {
  display: grid;
  gap: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--muted);
}
.login-form input {
  width: 100%;
  min-height: 40px;
  padding: 8px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--text);
  font: inherit;
}
.login-form input:focus-visible,
.btn-submit:focus-visible,
.btn-sso:focus-visible,
.break-glass summary:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.btn-submit {
  width: 100%;
  min-height: 40px;
  padding: 9px 14px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--card);
  color: var(--text);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
.btn-submit:hover:not(:disabled) {
  border-color: var(--accent);
  color: var(--accent);
}
.btn-submit:disabled {
  opacity: 0.55;
  cursor: not-allowed;
}
.login-toast {
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 9999;
  max-width: min(380px, calc(100vw - 32px));
  padding: 12px 16px;
  border-radius: 10px;
  background: var(--danger-bg);
  border: 1px solid var(--danger-border);
  color: var(--danger-text);
  box-shadow: var(--shadow);
  font-size: 13px;
  line-height: 1.4;
}
[hidden] {
  display: none !important;
}
`;

export const loginHtml = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Sign In · Google Workspace MCP</title>
  <link rel="icon" type="image/svg+xml" href="/admin/favicon.svg">
  <link rel="stylesheet" href="/login.css">
  <script src="/admin/theme.js"></script>
  <script src="/login.js" defer></script>
</head>
<body>
  <div id="loginToast" class="login-toast" role="alert" hidden></div>
  <main class="login-shell">
    <section class="login-card" aria-labelledby="loginHeading">
      <div class="login-brand">
        <img src="/admin/favicon.svg" alt="" width="38" height="38">
        <div>
          <h1 id="loginHeading">Google Workspace</h1>
          <p>MCP Administration Sign In</p>
        </div>
      </div>

      <div id="ssoSection" class="sso-section">
        <a id="ssoBtn" class="btn-sso" href="/api/auth/oidc/login">Sign in with Keycloak SSO</a>
        <div class="divider"><span>Or recovery access</span></div>
      </div>

      <details id="break-glass-details" class="break-glass">
        <summary>Administrator recovery sign-in</summary>
        <form id="loginForm" class="login-form">
          <label for="keyInput">
            Administrator Access Key
            <input id="keyInput" type="password" autocomplete="current-password" placeholder="Enter administrator access key" required>
          </label>
          <button id="signInBtn" type="submit" class="btn-submit" disabled>Sign In</button>
        </form>
      </details>
    </section>
  </main>
</body>
</html>
`;

export const loginJs = String.raw`(() => {
  const el = (id) => document.getElementById(id);
  const toastEl = el('loginToast');
  const ssoSection = el('ssoSection');
  const detailsEl = el('break-glass-details');
  const keyInput = el('keyInput');
  const signInBtn = el('signInBtn');
  const form = el('loginForm');
  let toastTimer = null;

  function showToast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      toastEl.hidden = true;
    }, 6500);
  }

  const ERROR_MESSAGES = {
    access_denied: 'Single sign-on was cancelled or denied by the identity provider.',
    oidc_user_not_allowed: 'Your SSO account is not authorized to administer this workspace.',
    not_allowed: 'Your SSO account is not authorized to administer this workspace.',
    oidc_disabled: 'Single sign-on is not enabled yet. Sign in with the administrator recovery key.',
    state_mismatch: 'Your sign-in session expired. Please try signing in again.',
    tx_expired: 'Your sign-in session expired. Please try signing in again.',
    tx_invalid: 'Your sign-in request could not be verified. Please try again.',
    token_exchange: 'Identity provider token exchange failed. Verify SSO settings.',
    invalid_token: 'Identity token validation failed. Check SSO client configuration.',
  };

  const params = new URLSearchParams(window.location.search);
  const errCode = params.get('oidc_error') || params.get('error');
  if (errCode) {
    showToast(ERROR_MESSAGES[errCode] || 'Single sign-on could not complete. Try again or use recovery access.');
    const cleanUrl = window.location.pathname + (window.location.hash || '');
    window.history.replaceState(null, '', cleanUrl);
  }

  if (keyInput && signInBtn) {
    keyInput.addEventListener('input', () => {
      signInBtn.disabled = !keyInput.value.trim();
    });
  }

  async function checkSession() {
    try {
      const res = await fetch('/api/auth/session', { credentials: 'same-origin' });
      if (!res.ok) return;
      const data = await res.json();
      if (data.authenticated) {
        window.location.replace('/admin' + (window.location.hash || ''));
        return;
      }
      if (data.oidc_enabled) {
        if (ssoSection) ssoSection.hidden = false;
        if (detailsEl && !errCode) detailsEl.open = false;
      } else {
        if (ssoSection) ssoSection.hidden = true;
        if (detailsEl) detailsEl.open = true;
      }
    } catch {
      if (detailsEl) detailsEl.open = true;
    }
  }

  if (form) {
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const val = keyInput ? keyInput.value : '';
      if (!val.trim()) return;
      if (signInBtn) signInBtn.disabled = true;
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          credentials: 'same-origin',
          headers: {
            'Content-Type': 'application/json',
            'X-Admin-Request': '1',
          },
          body: JSON.stringify({ key: val }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (res.status === 429) {
            showToast('Too many sign-in attempts. Please wait a few minutes and try again.');
          } else {
            showToast(body.message || 'Invalid administrator access key.');
          }
          return;
        }
        window.location.replace('/admin' + (window.location.hash || ''));
      } catch {
        showToast('Network error while signing in. Please try again.');
      } finally {
        if (keyInput) keyInput.value = '';
        if (signInBtn) signInBtn.disabled = true;
      }
    });
  }

  void checkSession();
})();
`;

export const adminThemeJs = String.raw`(() => {
  let theme = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  try {
    const saved = window.localStorage.getItem('workspace-theme');
    if (saved === 'light' || saved === 'dark') {
      theme = saved;
    }
  } catch {
    // ignore storage errors
  }
  document.documentElement.dataset.theme = theme;
})();
`;

export const adminStyleCss = String.raw`:root {
  color-scheme: light;
  --bg-primary: #f7f9fa;
  --bg-sidebar: #eff2f3;
  --bg-card: #ffffff;
  --bg-subtle: #f1f5f6;
  --border: #d8dfe1;
  --text-primary: #1d2527;
  --text-secondary: #5c696d;
  --accent: #0f766e;
  --accent-hover: #0d655e;
  --accent-subtle: #e3f3f0;
  --danger: #be123c;
  --danger-subtle: #ffe4e6;
  --warn: #b45309;
  --warn-subtle: #fef3c7;
  --ok: #15803d;
  --ok-subtle: #dcfce7;
  --shadow-sm: 0 1px 3px rgba(15, 23, 42, 0.06);
  --shadow-pop: 0 10px 28px rgba(15, 23, 42, 0.14);
  --header-height: 60px;
}
[data-theme="dark"] {
  color-scheme: dark;
  --bg-primary: #121617;
  --bg-sidebar: #171c1e;
  --bg-card: #1c2224;
  --bg-subtle: #232b2e;
  --border: #313c3f;
  --text-primary: #e8eff0;
  --text-secondary: #9aa7ab;
  --accent: #2dd4bf;
  --accent-hover: #5eead4;
  --accent-subtle: #193532;
  --danger: #fb7185;
  --danger-subtle: #3b1820;
  --warn: #fbbf24;
  --warn-subtle: #3a2a10;
  --ok: #4ade80;
  --ok-subtle: #163322;
  --shadow-sm: 0 1px 3px rgba(0, 0, 0, 0.3);
  --shadow-pop: 0 12px 32px rgba(0, 0, 0, 0.48);
}
* {
  box-sizing: border-box;
}
html, body {
  margin: 0;
  height: 100%;
  width: 100%;
  overflow-x: hidden;
  background: var(--bg-primary);
  color: var(--text-primary);
  font: 14px/1.5 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}
[hidden] {
  display: none !important;
}
.app-shell {
  display: grid;
  grid-template-columns: 240px minmax(0, 1fr);
  min-height: 100vh;
  width: 100%;
  max-width: none;
}
.app-sidebar {
  display: flex;
  flex-direction: column;
  background: var(--bg-sidebar);
  border-right: 1px solid var(--border);
  position: sticky;
  top: 0;
  height: 100vh;
  min-width: 0;
  z-index: 60;
}
.app-brand {
  height: var(--header-height);
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 16px;
  border-bottom: 1px solid var(--border);
  flex-shrink: 0;
}
.app-brand img {
  width: 32px;
  height: 32px;
  border-radius: 7px;
  flex-shrink: 0;
}
.app-brand strong {
  display: block;
  font-size: 14px;
  line-height: 1.25;
}
.app-brand small {
  display: block;
  font-size: 11px;
  color: var(--text-secondary);
}
.sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 10px;
  overflow-y: auto;
  flex: 1;
}
.sidebar-nav a {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  color: var(--text-secondary);
  text-decoration: none;
  font-size: 13px;
  font-weight: 500;
  border: 1px solid transparent;
  white-space: nowrap;
}
.sidebar-nav a:hover {
  background: var(--bg-card);
  color: var(--text-primary);
}
.sidebar-nav a[aria-current="page"] {
  background: var(--accent-subtle);
  color: var(--accent);
  border-color: var(--border);
  font-weight: 600;
}
.app-sidebar-footer {
  padding: 12px;
  border-top: 1px solid var(--border);
  display: grid;
  gap: 8px;
}
.session-pill {
  font-size: 11px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  padding: 0 4px;
}
.footer-actions {
  display: flex;
  gap: 6px;
}
.footer-actions button {
  flex: 1;
  min-height: 32px;
  padding: 5px 10px;
  font-size: 12px;
}
main.page-shell {
  max-width: none;
  width: 100%;
  min-width: 0;
  display: flex;
  flex-direction: column;
}
.page-header {
  height: var(--header-height);
  position: sticky;
  top: 0;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0 24px;
  background: var(--bg-primary);
  border-bottom: 1px solid var(--border);
}
.header-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}
.page-header h1 {
  font-size: 17px;
  font-weight: 650;
  margin: 0;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.header-right {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}
.updated-label {
  font-size: 12px;
  color: var(--text-secondary);
}
.mobile-menu-btn {
  display: none;
  min-height: 34px;
  width: 36px;
  padding: 0;
  align-items: center;
  justify-content: center;
  font-size: 18px;
}
.page-content {
  width: 100%;
  max-width: none;
  min-width: 0;
  padding: 20px 24px 36px;
  display: grid;
  gap: 20px;
}
.page-section {
  display: grid;
  gap: 18px;
  min-width: 0;
  width: 100%;
}
.card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 18px 20px;
  box-shadow: var(--shadow-sm);
  min-width: 0;
}
.card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-bottom: 14px;
}
.card-header h2,
.card-header h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 650;
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.card-subtitle {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}
.metrics-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 14px;
}
.metric-card {
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 14px 16px;
  min-width: 0;
}
.metric-card small {
  display: block;
  font-size: 12px;
  color: var(--text-secondary);
}
.metric-card strong {
  display: block;
  font-size: 22px;
  font-weight: 650;
  margin-top: 4px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: var(--accent-subtle);
  color: var(--accent);
  white-space: nowrap;
}
.badge-ok {
  background: var(--ok-subtle);
  color: var(--ok);
}
.badge-warn {
  background: var(--warn-subtle);
  color: var(--warn);
}
.badge-danger {
  background: var(--danger-subtle);
  color: var(--danger);
}
.secret-copy-slot {
  height: 58px;
  min-height: 58px;
  max-height: 58px;
  overflow: hidden;
  border: 1px dashed var(--border);
  border-radius: 10px;
  background: var(--bg-subtle);
  padding: 0 14px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 14px;
}
.secret-copy-slot[data-active="true"] {
  border-style: solid;
  border-color: var(--accent);
  background: var(--accent-subtle);
}
.secret-slot-text {
  font-size: 12px;
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
  flex: 1;
}
.secret-copy-slot[data-active="true"] .secret-slot-text {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  color: var(--text-primary);
  font-weight: 600;
}
.secret-slot-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}
.table-scroll {
  width: 100%;
  max-width: 100%;
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: var(--bg-card);
}
table {
  width: 100%;
  border-collapse: collapse;
}
th, td {
  text-align: left;
  vertical-align: middle;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
}
th {
  font-size: 11px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.03em;
  color: var(--text-secondary);
  background: var(--bg-subtle);
  white-space: nowrap;
}
tbody tr:last-child td {
  border-bottom: 0;
}
.cell-mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  white-space: nowrap;
}
.cell-scopes {
  font-size: 12px;
  color: var(--text-secondary);
  max-width: 360px;
  overflow-wrap: anywhere;
}
.row-actions {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-wrap: nowrap;
  white-space: nowrap;
}
button,
.btn-link {
  font: inherit;
  font-size: 13px;
  font-weight: 500;
  min-height: 36px;
  padding: 6px 12px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  cursor: pointer;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  text-decoration: none;
  white-space: nowrap;
}
button:hover:not(:disabled),
.btn-link:hover {
  border-color: var(--accent);
  color: var(--accent);
}
button:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}
.btn-primary {
  background: var(--accent);
  border-color: var(--accent);
  color: #ffffff;
}
[data-theme="dark"] .btn-primary {
  color: #0b1413;
}
.btn-primary:hover:not(:disabled) {
  background: var(--accent-hover);
  border-color: var(--accent-hover);
  color: #ffffff;
}
[data-theme="dark"] .btn-primary:hover:not(:disabled) {
  color: #0b1413;
}
.btn-danger {
  color: var(--danger);
}
.btn-danger:hover:not(:disabled) {
  border-color: var(--danger);
  background: var(--danger-subtle);
  color: var(--danger);
}
.btn-row {
  height: 28px;
  min-height: 28px;
  padding: 0 9px;
  font-size: 12px;
  border-radius: 6px;
  white-space: nowrap;
}
.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px;
}
.form-inline {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 12px;
  margin-bottom: 14px;
}
.field {
  display: grid;
  gap: 5px;
  min-width: 0;
  flex: 1;
}
.field-full {
  grid-column: 1 / -1;
}
.field > span {
  font-size: 12px;
  font-weight: 500;
  color: var(--text-secondary);
}
input[type="text"],
input[type="url"],
input[type="number"],
input[type="password"],
input[type="file"] {
  width: 100%;
  min-height: 38px;
  padding: 7px 11px;
  border-radius: 8px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  font: inherit;
  min-width: 0;
}
input[type="checkbox"] {
  width: 16px;
  height: 16px;
  accent-color: var(--accent);
}
.checkbox-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
}
.form-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  margin-top: 14px;
}
.kv-list {
  display: grid;
  grid-template-columns: 200px minmax(0, 1fr);
  margin: 0;
}
.kv-list dt,
.kv-list dd {
  margin: 0;
  padding: 10px 0;
  border-bottom: 1px solid var(--border);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.kv-list dt {
  color: var(--text-secondary);
  font-weight: 500;
}
.kv-list dd:last-of-type,
.kv-list dt:nth-last-of-type(1) {
  border-bottom: 0;
}
.code-box {
  margin: 10px 0 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: var(--bg-subtle);
  border: 1px solid var(--border);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}
.lnc-select-trigger {
  width: 100%;
  min-height: 38px;
  padding: 7px 12px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  text-align: left;
  white-space: nowrap;
  cursor: pointer;
}
.lnc-select-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  min-width: 0;
}
.lnc-select-chevron {
  font-size: 11px;
  color: var(--text-secondary);
  flex-shrink: 0;
}
.lnc-select-menu {
  position: fixed;
  z-index: 9800;
  background: var(--bg-card);
  border: 1px solid var(--border);
  border-radius: 10px;
  padding: 4px;
  box-shadow: var(--shadow-pop);
  max-height: 240px;
  overflow-y: auto;
  min-width: 180px;
}
.lnc-select-option {
  width: 100%;
  min-height: 32px;
  padding: 6px 10px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--text-primary);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  text-align: left;
  font-size: 13px;
  white-space: nowrap;
  cursor: pointer;
}
.lnc-select-option:hover,
.lnc-select-option[aria-selected="true"] {
  background: var(--accent-subtle);
  color: var(--accent);
}
.toast-region {
  position: fixed;
  top: 68px;
  right: 20px;
  z-index: 9500;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: min(380px, calc(100vw - 32px));
  pointer-events: none;
}
.toast-item {
  pointer-events: auto;
  padding: 11px 14px;
  border-radius: 10px;
  border: 1px solid var(--border);
  background: var(--bg-card);
  color: var(--text-primary);
  box-shadow: var(--shadow-pop);
  font-size: 13px;
  line-height: 1.4;
}
.toast-item[data-kind="error"] {
  border-color: var(--danger);
  background: var(--danger-subtle);
  color: var(--danger);
}
.toast-item[data-kind="ok"] {
  border-color: var(--accent);
}
.drawer-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
  z-index: 50;
}
dialog {
  width: min(460px, calc(100vw - 24px));
  border: 1px solid var(--border);
  border-radius: 12px;
  padding: 22px;
  background: var(--bg-card);
  color: var(--text-primary);
  box-shadow: var(--shadow-pop);
}
dialog::backdrop {
  background: rgba(0, 0, 0, 0.45);
}
dialog h2 {
  margin: 0 0 8px;
  font-size: 16px;
}
dialog p {
  margin: 0 0 18px;
  color: var(--text-secondary);
  font-size: 13px;
}
.dialog-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}
.muted {
  color: var(--text-secondary);
  font-size: 12px;
}
.sr-copy-helper {
  position: fixed;
  top: -9999px;
  left: -9999px;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}
@media (max-width: 1024px) {
  .metrics-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}
@media (max-width: 900px) {
  .app-shell {
    grid-template-columns: minmax(0, 1fr);
  }
  .mobile-menu-btn {
    display: inline-flex;
  }
  .app-sidebar {
    position: fixed;
    top: 0;
    left: 0;
    bottom: 0;
    width: min(260px, calc(100vw - 48px));
    transform: translateX(-105%);
    transition: transform 0.18s ease;
    box-shadow: var(--shadow-pop);
  }
  .app-sidebar[data-open="true"] {
    transform: translateX(0);
  }
  .page-header {
    padding: 0 14px;
  }
  .updated-label {
    display: none;
  }
  .page-content {
    padding: 14px 14px 28px;
  }
  .card {
    padding: 14px;
  }
  .form-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .kv-list {
    grid-template-columns: minmax(0, 1fr);
  }
  .kv-list dt {
    border-bottom: 0;
    padding-bottom: 2px;
  }
  .kv-list dd {
    padding-top: 0;
  }
}
@media (max-width: 640px) {
  .metrics-grid {
    grid-template-columns: minmax(0, 1fr);
  }
  .secret-copy-slot {
    height: 76px;
    min-height: 76px;
    max-height: 76px;
    flex-wrap: wrap;
    padding: 8px 12px;
  }
  .form-inline {
    flex-direction: column;
    align-items: stretch;
  }
}
`;

export const adminHtml = String.raw`<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Google Workspace · MCP Administration</title>
  <link rel="icon" type="image/svg+xml" href="/admin/favicon.svg">
  <link rel="stylesheet" href="/admin/style.css">
  <script src="/admin/theme.js"></script>
  <script src="/admin/app.js" defer></script>
</head>
<body data-authenticated="true">
  <div id="toast-region" class="toast-region" aria-live="polite"></div>
  <div id="drawerBackdrop" class="drawer-backdrop" hidden></div>

  <div class="app-shell">
    <aside id="sidebar" class="app-sidebar" aria-label="Workspace Navigation">
      <div class="app-brand">
        <img src="/admin/favicon.svg" alt="" width="32" height="32">
        <div>
          <strong id="brandTitle">Google Workspace</strong>
          <small>MCP Administration</small>
        </div>
      </div>

      <nav id="nav" class="sidebar-nav" aria-label="Administration">
        <a href="#accounts" data-nav="accounts">Accounts</a>
        <a href="#oauth" data-nav="oauth">OAuth &amp; Files</a>
        <a href="#api-keys" data-nav="api-keys">API Keys</a>
        <a href="#llm-providers" data-nav="llm-providers">LLM Providers</a>
        <a href="#mcp-connectors" data-nav="mcp-connectors">MCP Connectors</a>
        <a href="#settings" data-nav="settings">Settings</a>
      </nav>

      <div class="app-sidebar-footer">
        <div id="sessionIdentity" class="session-pill">Signed in</div>
        <div class="footer-actions">
          <button id="themeBtn" type="button" title="Toggle Theme">Theme</button>
          <button id="logoutBtn" type="button">Sign Out</button>
        </div>
      </div>
    </aside>

    <main class="page-shell">
      <header class="page-header">
        <div class="header-left">
          <button id="mobileMenuBtn" type="button" class="mobile-menu-btn" aria-label="Open navigation" aria-expanded="false">&#9776;</button>
          <h1 id="pageTitle">Accounts</h1>
        </div>
        <div class="header-right">
          <span id="updatedLabel" class="updated-label"></span>
          <button id="refreshBtn" type="button" title="Refresh status">Refresh</button>
        </div>
      </header>

      <div class="page-content">
        <section data-page="accounts" class="page-section">
          <div class="metrics-grid">
            <div class="metric-card">
              <small>Connected Accounts</small>
              <strong id="accountCount">0</strong>
            </div>
            <div class="metric-card">
              <small>Refresh Tokens</small>
              <strong id="tokenCount">0</strong>
            </div>
            <div class="metric-card">
              <small>Default Account</small>
              <strong id="defaultAccount">None</strong>
            </div>
            <div class="metric-card">
              <small>Workspace Domains</small>
              <strong>Drive · Docs · Gmail</strong>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2>Authorized Google Accounts</h2>
                <p class="card-subtitle">Manage connected Google Workspace identities used by MCP tools.</p>
              </div>
              <a class="btn-link" href="#oauth">+ Connect Account</a>
            </div>
            <div class="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Account Alias</th>
                    <th>Google Identity</th>
                    <th>Granted Scopes</th>
                    <th>Token Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody id="accountsBody"></tbody>
              </table>
            </div>
          </div>
        </section>

        <section data-page="oauth" class="page-section" hidden>
          <div class="card">
            <div class="card-header">
              <div>
                <h2>OAuth Client &amp; Token Storage</h2>
                <p class="card-subtitle">Verify Desktop OAuth client configuration and local token readiness.</p>
              </div>
            </div>
            <div class="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Component</th>
                    <th>Configuration Mode</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody id="filesBody"></tbody>
              </table>
            </div>
            <form id="uploadForm" class="form-inline">
              <label class="field">
                <span>Google Desktop OAuth Credentials (.json)</span>
                <input id="credentialsFile" type="file" accept=".json,application/json" required>
              </label>
              <button type="submit" class="btn-primary">Upload Credentials</button>
            </form>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2>Authorize Google Account</h2>
                <p class="card-subtitle">Launch an OAuth consent session to add or re-authorize a Google account alias.</p>
              </div>
            </div>
            <form id="consentForm" class="form-inline">
              <label class="field">
                <span>Account Alias</span>
                <input id="consentAlias" type="text" value="default" pattern="[a-z0-9][a-z0-9_-]{0,31}" required>
              </label>
              <div class="field">
                <span id="gmailSelectLabel">Gmail Permissions</span>
                <button id="gmailSelectTrigger" type="button" class="lnc-select-trigger" data-value="read" aria-labelledby="gmailSelectLabel" aria-haspopup="listbox" aria-expanded="false">
                  <span class="lnc-select-label">Read Only</span>
                  <span class="lnc-select-chevron">&#9662;</span>
                </button>
              </div>
              <button type="submit" class="btn-primary">Start Google Consent</button>
              <button id="cancelConsentBtn" type="button">Cancel</button>
            </form>
            <p id="consentStateText" class="muted"></p>
            <p><a id="authorizeLink" class="btn-link" hidden target="_blank" rel="noreferrer">Open Google Consent Page</a></p>
            <pre id="tunnelHint" class="code-box" hidden></pre>
          </div>
        </section>

        <section data-page="api-keys" class="page-section" hidden>
          <div class="card" id="keys-card">
            <div class="card-header">
              <div>
                <h2>MCP Client API Keys</h2>
                <p class="card-subtitle">Issue, copy, rotate, or revoke bearer keys for direct MCP clients.</p>
              </div>
            </div>

            <div id="apikey-secret-slot" class="secret-copy-slot" data-active="false">
              <span id="apikeySlotText" class="secret-slot-text">Secret reveal slot ready — create, copy, or rotate a key to view it here.</span>
              <div class="secret-slot-actions">
                <button id="apikeySlotCopy" type="button" class="btn-row" hidden>Copy</button>
                <button id="apikeySlotClear" type="button" class="btn-row" hidden>Clear</button>
              </div>
            </div>

            <form id="createKeyForm" class="form-inline">
              <label class="field">
                <span>New Key Label</span>
                <input id="newKeyLabel" type="text" maxlength="80" placeholder="e.g. Claude Desktop · Production" required>
              </label>
              <button type="submit" class="btn-primary">+ Create API Key</button>
            </form>

            <div class="table-scroll" id="keys-table-card">
              <table>
                <thead>
                  <tr>
                    <th>Label</th>
                    <th>Key Preview</th>
                    <th>Status</th>
                    <th>Created</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody id="apiKeysBody"></tbody>
              </table>
            </div>
          </div>

          <div class="card" id="oidc-card">
            <div class="card-header">
              <div>
                <h2>Keycloak Single Sign-On <span id="oidcSourceBadge" class="badge">Default</span></h2>
                <p class="card-subtitle">Configure OpenID Connect (PKCE S256) administrator sign-in with live reload.</p>
              </div>
              <span id="oidcActiveBadge" class="badge">Inactive</span>
            </div>

            <form id="oidcForm">
              <div class="form-grid">
                <div class="field field-full">
                  <label class="checkbox-row">
                    <input id="oidcEnabled" type="checkbox">
                    <span>Enable Keycloak Single Sign-On</span>
                  </label>
                </div>
                <label class="field">
                  <span>Issuer URL</span>
                  <input id="oidcIssuer" type="url" placeholder="https://auth.lengoc.me/realms/lengoc">
                </label>
                <label class="field">
                  <span>Client ID</span>
                  <input id="oidcClientId" type="text" placeholder="google-drive-mcp">
                </label>
                <label class="field">
                  <span>Client Secret (Optional for PKCE public client)</span>
                  <input id="oidcClientSecret" type="password" autocomplete="new-password" placeholder="Leave blank to keep existing secret">
                </label>
                <label class="field">
                  <span>Redirect URI</span>
                  <input id="oidcRedirectUri" type="url" placeholder="https://google-mcp.lengoc.me/api/auth/oidc/callback">
                </label>
                <label class="field">
                  <span>Scopes</span>
                  <input id="oidcScopes" type="text" placeholder="openid profile email">
                </label>
                <label class="field">
                  <span>Allowed Users (comma-separated)</span>
                  <input id="oidcAllowedUsers" type="text" placeholder="louis, admin@lengoc.me">
                </label>
                <label class="field">
                  <span>Allowed Groups / Roles (comma-separated)</span>
                  <input id="oidcAllowedGroups" type="text" placeholder="lnc-admins">
                </label>
                <label class="field">
                  <span>Idle Session Timeout (seconds)</span>
                  <input id="oidcIdleTtl" type="number" min="60" max="31536000" value="43200">
                </label>
                <label class="field">
                  <span>Max Session Lifetime (seconds)</span>
                  <input id="oidcMaxTtl" type="number" min="300" max="31536000" value="604800">
                </label>
              </div>
              <div class="form-actions">
                <button id="oidcSaveBtn" type="submit" class="btn-primary">Save SSO Settings</button>
                <button id="oidcTestBtn" type="button">Test Discovery</button>
                <button id="oidcResetBtn" type="button">Reset Defaults</button>
              </div>
            </form>
          </div>

          <div class="card" id="mgmt-card">
            <div class="card-header">
              <div>
                <h2>Recovery Access &amp; Active Sessions <span id="mgmtSourceBadge" class="badge">Configured</span></h2>
                <p class="card-subtitle">Rotate the break-glass administrator key or sign out all active browser sessions.</p>
              </div>
              <button id="revokeSessionsBtn" type="button" class="btn-danger">Revoke All Sessions</button>
            </div>
            <form id="rotateMgmtForm" class="form-grid">
              <label class="field">
                <span>Current Recovery Key</span>
                <input id="currentMgmtKey" type="password" autocomplete="current-password" required>
              </label>
              <label class="field">
                <span>Replacement Recovery Key (min 16 characters)</span>
                <input id="replacementMgmtKey" type="password" autocomplete="new-password" minlength="16" maxlength="256" required>
              </label>
              <div class="field field-full">
                <div>
                  <button type="submit">Rotate Recovery Key</button>
                </div>
              </div>
            </form>
          </div>
        </section>

        <section data-page="llm-providers" class="page-section" hidden>
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Pure MCP Tool Server <span class="badge">Rule T1 · No Local AI Runtime</span></h2>
                <p class="card-subtitle">Google Workspace MCP exposes Drive, Docs, Sheets, Slides, Calendar, and Gmail tools without hosting model inference.</p>
              </div>
            </div>
            <dl class="kv-list">
              <dt>Service Role</dt>
              <dd>Upstream Model Context Protocol (MCP) Server for Google Workspace</dd>
              <dt>Model Routing</dt>
              <dd>Handled externally by connected MCP hubs and agent clients</dd>
              <dt>Hub Integration</dt>
              <dd><a href="#mcp-connectors">Manage Business MCP Hub pairing in MCP Connectors</a></dd>
              <dt>Direct Client Keys</dt>
              <dd><a href="#api-keys">Manage bearer keys in API Keys</a></dd>
            </dl>
          </div>
        </section>

        <section data-page="mcp-connectors" class="page-section" hidden>
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Business MCP Hub &amp; Connector Pairings <span class="badge">Rule T1 · Direct Hub</span></h2>
                <p class="card-subtitle">Pair Google Workspace MCP directly with Business MCP Hub and manage connector credentials.</p>
              </div>
              <a id="openHubLink" class="btn-link" href="https://business-mcp.lengoc.me/admin#/mcp-connectors" target="_blank" rel="noreferrer">Open Business MCP Hub</a>
            </div>

            <div id="connector-secret-slot" class="secret-copy-slot" data-active="false">
              <span id="connectorSlotText" class="secret-slot-text">Connector secret slot ready — copy or rotate a connector credential to view it here.</span>
              <div class="secret-slot-actions">
                <button id="connectorSlotCopy" type="button" class="btn-row" hidden>Copy</button>
                <button id="connectorSlotClear" type="button" class="btn-row" hidden>Clear</button>
              </div>
            </div>

            <form id="connectorForm" class="form-inline">
              <label class="field">
                <span>Connector Name</span>
                <input id="connName" type="text" placeholder="e.g. Secondary MCP Relay" required>
              </label>
              <label class="field">
                <span>Hub Endpoint URL</span>
                <input id="connHubUrl" type="url" value="https://business-mcp.lengoc.me" required>
              </label>
              <div class="field">
                <span id="connAliasLabel">Google Account Alias</span>
                <button id="connAliasTrigger" type="button" class="lnc-select-trigger" data-value="default" aria-labelledby="connAliasLabel" aria-haspopup="listbox" aria-expanded="false">
                  <span class="lnc-select-label">default</span>
                  <span class="lnc-select-chevron">&#9662;</span>
                </button>
              </div>
              <button type="submit" class="btn-primary">+ Add Connector</button>
            </form>

            <div class="table-scroll" id="connectors-table-card">
              <table>
                <thead>
                  <tr>
                    <th>Connector</th>
                    <th>Hub Target</th>
                    <th>Account Alias</th>
                    <th>Token Preview</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody id="connectorsBody"></tbody>
              </table>
            </div>
          </div>
        </section>

        <section data-page="settings" class="page-section" hidden>
          <div class="card">
            <div class="card-header">
              <div>
                <h2>Workspace Preferences</h2>
                <p class="card-subtitle">Customize operator display defaults and public callback metadata.</p>
              </div>
            </div>
            <form id="settingsForm">
              <div class="form-grid">
                <label class="field">
                  <span>Workspace Display Name</span>
                  <input id="setWorkspaceLabel" type="text" maxlength="80" value="Google Workspace MCP">
                </label>
                <label class="field">
                  <span>Public Service URL</span>
                  <input id="setPublicUrl" type="url" placeholder="https://google-mcp.lengoc.me">
                </label>
                <div class="field">
                  <span id="setGmailModeLabel">Default Consent Permission</span>
                  <button id="setGmailModeTrigger" type="button" class="lnc-select-trigger" data-value="read" aria-labelledby="setGmailModeLabel" aria-haspopup="listbox" aria-expanded="false">
                    <span class="lnc-select-label">Read Only</span>
                    <span class="lnc-select-chevron">&#9662;</span>
                  </button>
                </div>
                <div class="field">
                  <span id="setThemeLabel">Default Interface Theme</span>
                  <button id="setThemeTrigger" type="button" class="lnc-select-trigger" data-value="system" aria-labelledby="setThemeLabel" aria-haspopup="listbox" aria-expanded="false">
                    <span class="lnc-select-label">System Preference</span>
                    <span class="lnc-select-chevron">&#9662;</span>
                  </button>
                </div>
              </div>
              <div class="form-actions">
                <button type="submit" class="btn-primary">Save Preferences</button>
              </div>
            </form>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2>Authentication &amp; Service Posture</h2>
                <p class="card-subtitle">Read-only summary of active identity posture and MCP transport readiness.</p>
              </div>
            </div>
            <dl id="postureList" class="kv-list"></dl>
          </div>

          <div class="card">
            <div class="card-header">
              <div>
                <h2>Recent Activity</h2>
                <p class="card-subtitle">Latest administrative events across SSO, keys, connectors, and accounts.</p>
              </div>
            </div>
            <div class="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Time</th>
                    <th>Actor</th>
                    <th>Event</th>
                    <th>Target</th>
                  </tr>
                </thead>
                <tbody id="auditBody"></tbody>
              </table>
            </div>
          </div>
        </section>
      </div>
    </main>
  </div>

  <dialog id="confirmUploadDialog">
    <h2>Replace Desktop OAuth Credentials?</h2>
    <p>Replacing the OAuth client backs up existing credentials cleanly. Restart the service if switching Google Cloud projects.</p>
    <div class="dialog-actions">
      <button id="cancelUploadBtn" type="button">Cancel</button>
      <button id="confirmUploadBtn" type="button" class="btn-primary">Replace Credentials</button>
    </div>
  </dialog>

  <dialog id="confirmRotateMgmtDialog">
    <h2>Rotate Recovery Key?</h2>
    <p>Rotating the recovery key immediately signs out all active browser sessions. Store the new key safely before continuing.</p>
    <div class="dialog-actions">
      <button id="cancelRotateMgmtBtn" type="button">Cancel</button>
      <button id="confirmRotateMgmtBtn" type="button" class="btn-primary">Confirm Rotation</button>
    </div>
  </dialog>
</body>
</html>
`;

export const adminAppJs = String.raw`(() => {
  const el = (id) => document.getElementById(id);

  let csrfToken = '';
  let latestState = null;
  let activeMenu = null;
  let activeTrigger = null;

  const CANONICAL_PAGES = ['accounts', 'oauth', 'api-keys', 'llm-providers', 'mcp-connectors', 'settings'];
  const PAGE_TITLES = {
    'accounts': 'Accounts',
    'oauth': 'OAuth & Files',
    'api-keys': 'API Keys',
    'llm-providers': 'LLM Providers',
    'mcp-connectors': 'MCP Connectors',
    'settings': 'Settings',
  };
  const HASH_ALIASES = {
    'access': 'api-keys',
    'keys': 'api-keys',
    'oidc': 'api-keys',
    'sso': 'api-keys',
    'providers': 'llm-providers',
    'models': 'llm-providers',
    'mcp': 'mcp-connectors',
    'connectors': 'mcp-connectors',
    'integrations': 'mcp-connectors',
    'tools': 'mcp-connectors',
  };

  function toast(message, kind = 'ok') {
    const region = el('toast-region');
    if (!region) return;
    while (region.children.length >= 4) {
      region.firstElementChild.remove();
    }
    const item = document.createElement('div');
    item.className = 'toast-item';
    item.dataset.kind = kind;
    item.textContent = String(message || '');
    region.appendChild(item);
    setTimeout(() => {
      if (item.parentNode) item.remove();
    }, 4800);
  }

  async function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch {
        // fallback below
      }
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', 'true');
    ta.className = 'sr-copy-helper';
    ta.hidden = false;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try {
      ok = document.execCommand('copy');
    } catch {
      ok = false;
    }
    ta.remove();
    return ok;
  }

  function setSecretSlot(prefix, label, secretValue) {
    const slot = el(prefix + '-secret-slot');
    const textEl = el(prefix + 'SlotText');
    const copyBtn = el(prefix + 'SlotCopy');
    const clearBtn = el(prefix + 'SlotClear');
    if (!slot || !textEl || !copyBtn || !clearBtn) return;
    if (!secretValue) {
      slot.dataset.active = 'false';
      slot.dataset.secret = '';
      textEl.textContent = prefix === 'apikey'
        ? 'Secret reveal slot ready — create, copy, or rotate a key to view it here.'
        : 'Connector secret slot ready — copy or rotate a connector credential to view it here.';
      copyBtn.hidden = true;
      clearBtn.hidden = true;
      return;
    }
    slot.dataset.active = 'true';
    slot.dataset.secret = secretValue;
    textEl.textContent = label + ': ' + secretValue;
    copyBtn.hidden = false;
    clearBtn.hidden = false;
  }

  function bindSecretSlot(prefix) {
    const slot = el(prefix + '-secret-slot');
    const copyBtn = el(prefix + 'SlotCopy');
    const clearBtn = el(prefix + 'SlotClear');
    if (!slot || !copyBtn || !clearBtn) return;
    copyBtn.addEventListener('click', async () => {
      const secret = slot.dataset.secret || '';
      if (!secret) return;
      await copyText(secret);
      toast('Copied secret to clipboard.');
    });
    clearBtn.addEventListener('click', () => {
      setSecretSlot(prefix, '', '');
    });
  }

  // Body-portaled concentric Popper select (10px outer / 6px inner, >=32px taskbar flip)
  const selectRegistry = new Map();

  function closeActiveMenu() {
    if (activeMenu) {
      activeMenu.remove();
      activeMenu = null;
    }
    if (activeTrigger) {
      activeTrigger.setAttribute('aria-expanded', 'false');
      activeTrigger = null;
    }
  }

  function registerSelect(triggerId, options, onChange) {
    const trigger = el(triggerId);
    if (!trigger) return;
    selectRegistry.set(triggerId, { options, onChange });

    trigger.addEventListener('click', (ev) => {
      ev.stopPropagation();
      if (activeTrigger === trigger) {
        closeActiveMenu();
        return;
      }
      closeActiveMenu();
      const entry = selectRegistry.get(triggerId);
      if (!entry || !entry.options.length) return;

      const menu = document.createElement('div');
      menu.className = 'lnc-select-menu';
      menu.setAttribute('role', 'listbox');
      const currentVal = trigger.dataset.value || '';

      for (const opt of entry.options) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'lnc-select-option';
        btn.setAttribute('role', 'option');
        btn.setAttribute('aria-selected', opt.value === currentVal ? 'true' : 'false');
        btn.textContent = opt.label;
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          setSelectValue(triggerId, opt.value);
          closeActiveMenu();
          if (entry.onChange) entry.onChange(opt.value);
        });
        menu.appendChild(btn);
      }

      document.body.appendChild(menu);
      activeMenu = menu;
      activeTrigger = trigger;
      trigger.setAttribute('aria-expanded', 'true');

      const rect = trigger.getBoundingClientRect();
      menu.style.minWidth = Math.max(180, Math.round(rect.width)) + 'px';
      const menuRect = menu.getBoundingClientRect();
      const taskbarSafeMargin = 32;
      const spaceBelow = window.innerHeight - rect.bottom - taskbarSafeMargin;
      const flipUp = menuRect.height > spaceBelow && rect.top > spaceBelow;
      const top = flipUp
        ? Math.max(8, Math.round(rect.top - menuRect.height - 6))
        : Math.round(rect.bottom + 6);
      const left = Math.max(8, Math.min(Math.round(rect.left), window.innerWidth - Math.round(menuRect.width) - 8));
      menu.style.top = top + 'px';
      menu.style.left = left + 'px';
    });
  }

  function setSelectOptions(triggerId, options, preferredValue) {
    const entry = selectRegistry.get(triggerId);
    if (!entry) return;
    entry.options = options;
    const targetVal = preferredValue !== undefined ? preferredValue : (el(triggerId)?.dataset.value || '');
    const exists = options.some((o) => o.value === targetVal);
    setSelectValue(triggerId, exists ? targetVal : (options[0]?.value || ''));
  }

  function setSelectValue(triggerId, value) {
    const trigger = el(triggerId);
    const entry = selectRegistry.get(triggerId);
    if (!trigger || !entry) return;
    const match = entry.options.find((o) => o.value === value) || entry.options[0];
    if (!match) return;
    trigger.dataset.value = match.value;
    const labelSpan = trigger.querySelector('.lnc-select-label');
    if (labelSpan) labelSpan.textContent = match.label;
  }

  document.addEventListener('pointerdown', (ev) => {
    if (!activeMenu) return;
    if (activeMenu.contains(ev.target) || (activeTrigger && activeTrigger.contains(ev.target))) return;
    closeActiveMenu();
  });

  document.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') {
      if (activeMenu) {
        const prev = activeTrigger;
        closeActiveMenu();
        if (prev) prev.focus();
      }
      closeMobileDrawer();
    }
  });

  window.addEventListener('resize', closeActiveMenu);
  window.addEventListener('scroll', closeActiveMenu, true);

  function openMobileDrawer() {
    const sb = el('sidebar');
    const bd = el('drawerBackdrop');
    const btn = el('mobileMenuBtn');
    if (sb) sb.dataset.open = 'true';
    if (bd) bd.hidden = false;
    if (btn) btn.setAttribute('aria-expanded', 'true');
  }

  function closeMobileDrawer() {
    const sb = el('sidebar');
    const bd = el('drawerBackdrop');
    const btn = el('mobileMenuBtn');
    if (sb) delete sb.dataset.open;
    if (bd) bd.hidden = true;
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }

  function syncRoute() {
    closeActiveMenu();
    closeMobileDrawer();
    const raw = window.location.hash.replace(/^#\/?/, '').trim().toLowerCase();
    let target = raw || 'accounts';
    if (HASH_ALIASES[target]) {
      target = HASH_ALIASES[target];
      window.history.replaceState(null, '', '#' + target);
    } else if (!CANONICAL_PAGES.includes(target)) {
      target = 'accounts';
      if (raw) {
        window.history.replaceState(null, '', '#accounts');
      }
    }

    const titleEl = el('pageTitle');
    if (titleEl) titleEl.textContent = PAGE_TITLES[target] || 'Accounts';

    document.querySelectorAll('[data-page]').forEach((sec) => {
      sec.hidden = sec.dataset.page !== target;
    });
    document.querySelectorAll('#nav a').forEach((link) => {
      if (link.dataset.nav === target) {
        link.setAttribute('aria-current', 'page');
      } else {
        link.removeAttribute('aria-current');
      }
    });
  }

  async function apiFetch(url, options = {}) {
    const method = options.method || 'GET';
    const headers = {
      'Accept': 'application/json',
      'X-Admin-Request': '1',
      ...(options.headers || {}),
    };
    if (method !== 'GET' && method !== 'HEAD') {
      if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
      if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    }
    const res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) {
      window.location.replace('/login.html' + (window.location.hash || ''));
      throw new Error('session_expired');
    }
    if (!res.ok) {
      const err = new Error(data.message || data.error || 'Request failed');
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function renderAccounts(accounts, localMode) {
    const body = el('accountsBody');
    if (!body) return;
    body.replaceChildren();
    el('accountCount').textContent = String(accounts.length);
    el('tokenCount').textContent = String(accounts.filter((a) => a.hasRefreshToken).length);
    const defAcc = accounts.find((a) => a.isDefault);
    el('defaultAccount').textContent = defAcc ? defAcc.alias : 'None';

    if (!accounts.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'muted';
      td.textContent = 'No Google accounts authorized yet. Use OAuth & Files to connect an account.';
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }

    for (const acc of accounts) {
      const tr = document.createElement('tr');

      const tdAlias = document.createElement('td');
      tdAlias.textContent = acc.alias + (acc.isDefault ? ' ' : '');
      if (acc.isDefault) {
        const b = document.createElement('span');
        b.className = 'badge badge-ok';
        b.textContent = 'Default';
        tdAlias.appendChild(b);
      }

      const tdEmail = document.createElement('td');
      tdEmail.textContent = acc.email + (acc.pendingIdentity ? ' (pending)' : '');

      const tdScopes = document.createElement('td');
      tdScopes.className = 'cell-scopes';
      tdScopes.textContent = (acc.scopes || []).map((s) => s.split('/').pop()).join(', ');

      const tdToken = document.createElement('td');
      const tb = document.createElement('span');
      tb.className = 'badge ' + (acc.hasRefreshToken ? 'badge-ok' : 'badge-warn');
      tb.textContent = acc.hasRefreshToken ? 'Refresh Token Ready' : 'Access Only';
      tdToken.appendChild(tb);

      const tdAct = document.createElement('td');
      const bar = document.createElement('div');
      bar.className = 'row-actions';
      if (localMode && !acc.isDefault) {
        const setDefBtn = document.createElement('button');
        setDefBtn.type = 'button';
        setDefBtn.className = 'btn-row';
        setDefBtn.textContent = 'Set Default';
        setDefBtn.addEventListener('click', async () => {
          try {
            await apiFetch('/api/admin/accounts/' + encodeURIComponent(acc.alias) + '/default', { method: 'POST', body: {} });
            toast('Default account updated to ' + acc.alias + '.');
            await refreshAll();
          } catch (e) {
            toast(e.message, 'error');
          }
        });
        bar.appendChild(setDefBtn);
      }
      if (localMode) {
        const rmBtn = document.createElement('button');
        rmBtn.type = 'button';
        rmBtn.className = 'btn-row btn-danger';
        rmBtn.textContent = 'Remove';
        rmBtn.addEventListener('click', async () => {
          try {
            await apiFetch('/api/admin/accounts/' + encodeURIComponent(acc.alias), { method: 'DELETE' });
            toast('Removed account ' + acc.alias + '.');
            await refreshAll();
          } catch (e) {
            toast(e.message, 'error');
          }
        });
        bar.appendChild(rmBtn);
      }
      tdAct.appendChild(bar);

      tr.append(tdAlias, tdEmail, tdScopes, tdToken, tdAct);
      body.appendChild(tr);
    }
  }

  function renderFiles(files, consent) {
    const body = el('filesBody');
    if (!body) return;
    body.replaceChildren();
    const labels = {
      oauth: ['Google Desktop OAuth Client', 'Managed JSON Store'],
      accounts: ['Workspace Token Store', 'Managed Token Store'],
      mcpBearer: ['Static Upstream Bearer Fallback', 'Runtime Fallback'],
    };
    for (const f of files || []) {
      const tr = document.createElement('tr');
      const meta = labels[f.kind] || [f.kind, 'Managed'];
      const td1 = document.createElement('td');
      td1.textContent = meta[0];
      const td2 = document.createElement('td');
      td2.textContent = meta[1];
      const td3 = document.createElement('td');
      const b = document.createElement('span');
      b.className = 'badge ' + (f.present ? 'badge-ok' : 'badge-warn');
      b.textContent = f.present ? 'Present (' + f.bytes + ' B)' : 'Not Configured';
      td3.appendChild(b);
      tr.append(td1, td2, td3);
      body.appendChild(tr);
    }

    const flowText = el('consentStateText');
    const authLink = el('authorizeLink');
    const tunnelPre = el('tunnelHint');
    if (consent && consent.state) {
      flowText.textContent = 'Consent status: ' + consent.state + ' (' + consent.alias + ')';
      if (['completed', 'failed', 'expired'].includes(consent.state)) {
        authLink.hidden = true;
        authLink.removeAttribute('href');
        tunnelPre.hidden = true;
        tunnelPre.textContent = '';
      }
    } else {
      flowText.textContent = '';
    }
  }

  function renderApiKeys(keys) {
    const body = el('apiKeysBody');
    if (!body) return;
    body.replaceChildren();
    if (!keys || !keys.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 5;
      td.className = 'muted';
      td.textContent = 'No API keys issued yet. Create a key above.';
      tr.appendChild(td);
      body.appendChild(tr);
      return;
    }

    for (const k of keys) {
      const tr = document.createElement('tr');
      const tdLabel = document.createElement('td');
      tdLabel.textContent = k.label;

      const tdMask = document.createElement('td');
      tdMask.className = 'cell-mono';
      tdMask.textContent = k.masked;

      const tdStatus = document.createElement('td');
      const sb = document.createElement('span');
      sb.className = 'badge ' + (k.status === 'active' ? 'badge-ok' : 'badge-danger');
      sb.textContent = k.status === 'active' ? 'Active' : 'Revoked';
      tdStatus.appendChild(sb);

      const tdCreated = document.createElement('td');
      tdCreated.textContent = k.created_at ? new Date(k.created_at).toLocaleDateString() : '—';

      const tdAct = document.createElement('td');
      const bar = document.createElement('div');
      bar.className = 'row-actions';

      const btnCopy = document.createElement('button');
      btnCopy.type = 'button';
      btnCopy.className = 'btn-row';
      btnCopy.textContent = 'Copy';
      btnCopy.disabled = k.status !== 'active' || !k.copy_available;
      if (!k.copy_available && k.status === 'active') {
        btnCopy.title = 'Rotate this legacy key to enable copy';
      }
      btnCopy.addEventListener('click', async () => {
        try {
          const r = await apiFetch('/api/admin/api-keys/' + encodeURIComponent(k.id) + '/copy', { method: 'POST', body: {} });
          setSecretSlot('apikey', k.label, r.secret);
          await copyText(r.secret);
          toast('Copied API key for ' + k.label + '.');
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnRotate = document.createElement('button');
      btnRotate.type = 'button';
      btnRotate.className = 'btn-row';
      btnRotate.textContent = 'Rotate';
      btnRotate.addEventListener('click', async () => {
        try {
          const r = await apiFetch('/api/admin/api-keys/' + encodeURIComponent(k.id) + '/rotate', { method: 'POST', body: {} });
          setSecretSlot('apikey', k.label + ' (rotated)', r.secret);
          await copyText(r.secret);
          toast('Rotated API key for ' + k.label + '.');
          await refreshAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnRevoke = document.createElement('button');
      btnRevoke.type = 'button';
      btnRevoke.className = 'btn-row';
      btnRevoke.textContent = 'Revoke';
      btnRevoke.disabled = k.status === 'revoked';
      btnRevoke.addEventListener('click', async () => {
        try {
          await apiFetch('/api/admin/api-keys/' + encodeURIComponent(k.id) + '/revoke', { method: 'POST', body: {} });
          toast('Revoked API key ' + k.label + '.');
          await refreshAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnRemove = document.createElement('button');
      btnRemove.type = 'button';
      btnRemove.className = 'btn-row btn-danger';
      btnRemove.textContent = 'Remove';
      btnRemove.addEventListener('click', async () => {
        try {
          await apiFetch('/api/admin/api-keys/' + encodeURIComponent(k.id), { method: 'DELETE' });
          toast('Removed API key ' + k.label + '.');
          await refreshAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      bar.append(btnCopy, btnRotate, btnRevoke, btnRemove);
      tdAct.appendChild(bar);
      tr.append(tdLabel, tdMask, tdStatus, tdCreated, tdAct);
      body.appendChild(tr);
    }
  }

  function renderOidc(oidc) {
    if (!oidc) return;
    const srcBadge = el('oidcSourceBadge');
    const actBadge = el('oidcActiveBadge');
    if (srcBadge) {
      srcBadge.textContent = oidc.source === 'runtime' ? 'Runtime Override' : (oidc.source === 'env' ? 'Seeded' : 'Default');
    }
    if (actBadge) {
      actBadge.textContent = oidc.active ? 'SSO Active' : 'Inactive';
      actBadge.className = 'badge ' + (oidc.active ? 'badge-ok' : 'badge-warn');
    }
    el('oidcEnabled').checked = Boolean(oidc.enabled);
    el('oidcIssuer').value = oidc.issuer_url || '';
    el('oidcClientId').value = oidc.client_id || '';
    el('oidcClientSecret').value = '';
    el('oidcClientSecret').placeholder = oidc.client_secret_configured
      ? 'Configured (••••••••) — leave blank to keep'
      : 'Optional client secret';
    el('oidcRedirectUri').value = oidc.redirect_uri || '';
    el('oidcScopes').value = oidc.scopes || 'openid profile email';
    el('oidcAllowedUsers').value = (oidc.allowed_users || []).join(', ');
    el('oidcAllowedGroups').value = (oidc.allowed_groups || []).join(', ');
    el('oidcIdleTtl').value = String(oidc.session_idle_ttl_secs || 43200);
    el('oidcMaxTtl').value = String(oidc.session_max_ttl_secs || 604800);
  }

  function renderConnectors(connectors, accounts) {
    const aliasOpts = [{ value: 'default', label: 'default' }];
    for (const acc of accounts || []) {
      if (acc.alias && acc.alias !== 'default') {
        aliasOpts.push({ value: acc.alias, label: acc.alias + (acc.email ? ' (' + acc.email + ')' : '') });
      }
    }
    setSelectOptions('connAliasTrigger', aliasOpts);

    const primary = (connectors || []).find((c) => c.kind === 'hub_primary');
    const openHub = el('openHubLink');
    if (openHub && primary && primary.hub_url) {
      openHub.href = primary.hub_url.replace(/\/+$/, '') + '/admin#/mcp-connectors';
    }

    const body = el('connectorsBody');
    if (!body) return;
    body.replaceChildren();
    for (const c of connectors || []) {
      const tr = document.createElement('tr');
      const tdName = document.createElement('td');
      tdName.textContent = c.name + ' ';
      if (c.kind === 'hub_primary') {
        const hb = document.createElement('span');
        hb.className = 'badge';
        hb.textContent = 'Primary Hub';
        tdName.appendChild(hb);
      }

      const tdHub = document.createElement('td');
      tdHub.textContent = c.hub_url;

      const tdAlias = document.createElement('td');
      tdAlias.className = 'cell-mono';
      tdAlias.textContent = c.account_alias;

      const tdMask = document.createElement('td');
      tdMask.className = 'cell-mono';
      tdMask.textContent = c.masked;

      const tdStatus = document.createElement('td');
      const sb = document.createElement('span');
      sb.className = 'badge ' + (c.status === 'active' ? 'badge-ok' : 'badge-danger');
      sb.textContent = c.status === 'active' ? 'Paired' : 'Revoked';
      tdStatus.appendChild(sb);

      const tdAct = document.createElement('td');
      const bar = document.createElement('div');
      bar.className = 'row-actions';

      const btnCopy = document.createElement('button');
      btnCopy.type = 'button';
      btnCopy.className = 'btn-row';
      btnCopy.textContent = 'Copy';
      btnCopy.disabled = c.status !== 'active' || !c.copy_available;
      btnCopy.addEventListener('click', async () => {
        try {
          const r = await apiFetch('/api/admin/mcp-connectors/' + encodeURIComponent(c.id) + '/copy', { method: 'POST', body: {} });
          setSecretSlot('connector', c.name + ' Pairing Token', r.secret);
          await copyText(r.secret);
          toast('Copied pairing token for ' + c.name + '.');
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnRotate = document.createElement('button');
      btnRotate.type = 'button';
      btnRotate.className = 'btn-row';
      btnRotate.textContent = 'Rotate';
      btnRotate.addEventListener('click', async () => {
        try {
          const r = await apiFetch('/api/admin/mcp-connectors/' + encodeURIComponent(c.id) + '/rotate', { method: 'POST', body: {} });
          setSecretSlot('connector', c.name + ' (rotated)', r.secret);
          await copyText(r.secret);
          toast('Rotated credentials for ' + c.name + '.');
          await refreshAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnRevoke = document.createElement('button');
      btnRevoke.type = 'button';
      btnRevoke.className = 'btn-row';
      btnRevoke.textContent = 'Revoke';
      btnRevoke.disabled = c.status === 'revoked';
      btnRevoke.addEventListener('click', async () => {
        try {
          await apiFetch('/api/admin/mcp-connectors/' + encodeURIComponent(c.id) + '/revoke', { method: 'POST', body: {} });
          toast('Revoked connector ' + c.name + '.');
          await refreshAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnTest = document.createElement('button');
      btnTest.type = 'button';
      btnTest.className = 'btn-row';
      btnTest.textContent = 'Test';
      btnTest.addEventListener('click', async () => {
        try {
          const r = await apiFetch('/api/admin/mcp-connectors/' + encodeURIComponent(c.id) + '/test', { method: 'POST', body: {} });
          toast(r.summary || 'Connector ready.');
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      const btnRemove = document.createElement('button');
      btnRemove.type = 'button';
      btnRemove.className = 'btn-row btn-danger';
      btnRemove.textContent = 'Remove';
      btnRemove.addEventListener('click', async () => {
        try {
          await apiFetch('/api/admin/mcp-connectors/' + encodeURIComponent(c.id), { method: 'DELETE' });
          toast(c.kind === 'hub_primary' ? 'Reset primary hub pairing.' : 'Removed connector ' + c.name + '.');
          await refreshAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      });

      bar.append(btnCopy, btnRotate, btnRevoke, btnTest, btnRemove);
      tdAct.appendChild(bar);
      tr.append(tdName, tdHub, tdAlias, tdMask, tdStatus, tdAct);
      body.appendChild(tr);
    }
  }

  function renderSettings(data) {
    const runtimeSettings = data.runtime_settings || {};
    el('brandTitle').textContent = runtimeSettings.workspace_label || 'Google Workspace';
    el('setWorkspaceLabel').value = runtimeSettings.workspace_label || 'Google Workspace MCP';
    el('setPublicUrl').value = runtimeSettings.public_base_url || window.location.origin;
    setSelectValue('setGmailModeTrigger', runtimeSettings.default_gmail_mode || 'read');
    setSelectValue('setThemeTrigger', runtimeSettings.default_theme || 'system');

    const posture = el('postureList');
    if (posture) {
      posture.replaceChildren();
      const rows = [
        ['Signed-In Administrator', (data.session?.user || 'administrator') + ' (' + (data.session?.auth_method || 'session') + ')'],
        ['Keycloak SSO Posture', data.oidc?.active ? 'Enabled (' + data.oidc.client_id + ')' : 'Inactive — configure in API Keys'],
        ['MCP Streamable HTTP Endpoint', window.location.origin + '/mcp'],
        ['MCP Resource Subscriptions', data.settings?.resourcesDisabled ? 'Disabled (Tool-only posture)' : 'Enabled'],
        ['Permitted Hostnames', data.settings?.allowedHosts || 'Loopback & configured hosts'],
      ];
      for (const [k, v] of rows) {
        const dt = document.createElement('dt');
        dt.textContent = k;
        const dd = document.createElement('dd');
        dd.textContent = v;
        posture.append(dt, dd);
      }
    }

    const auditBody = el('auditBody');
    if (auditBody) {
      auditBody.replaceChildren();
      const events = data.audit || [];
      if (!events.length) {
        const tr = document.createElement('tr');
        const td = document.createElement('td');
        td.colSpan = 4;
        td.className = 'muted';
        td.textContent = 'No recent administrative events recorded yet.';
        tr.appendChild(td);
        auditBody.appendChild(tr);
      } else {
        for (const ev of events) {
          const tr = document.createElement('tr');
          const td1 = document.createElement('td');
          td1.textContent = ev.ts ? new Date(ev.ts).toLocaleString() : '—';
          const td2 = document.createElement('td');
          td2.textContent = ev.actor || 'admin';
          const td3 = document.createElement('td');
          td3.className = 'cell-mono';
          td3.textContent = ev.action || '';
          const td4 = document.createElement('td');
          td4.textContent = ev.target || '—';
          tr.append(td1, td2, td3, td4);
          auditBody.appendChild(tr);
        }
      }
    }
  }

  async function refreshAll() {
    const btn = el('refreshBtn');
    if (btn) btn.disabled = true;
    try {
      const data = await apiFetch('/api/admin/overview');
      latestState = data;
      if (data.csrf_token) csrfToken = data.csrf_token;
      const sessPill = el('sessionIdentity');
      if (sessPill && data.session) {
        sessPill.textContent = (data.session.user || 'admin') + ' · ' + (data.session.auth_method === 'oidc' ? 'SSO' : 'Recovery');
      }
      renderAccounts(data.accounts || [], Boolean(data.local_oauth_mode));
      renderFiles(data.files || [], data.consent || null);
      renderApiKeys(data.api_keys || []);
      renderOidc(data.oidc || null);
      renderConnectors(data.connectors || [], data.accounts || []);
      renderSettings(data);
      const upd = el('updatedLabel');
      if (upd) upd.textContent = 'Updated ' + new Date().toLocaleTimeString();
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function initBindings() {
    bindSecretSlot('apikey');
    bindSecretSlot('connector');

    registerSelect('gmailSelectTrigger', [
      { value: 'read', label: 'Read Only' },
      { value: 'drafts', label: 'Read + Drafts & Send' },
    ]);
    registerSelect('connAliasTrigger', [
      { value: 'default', label: 'default' },
    ]);
    registerSelect('setGmailModeTrigger', [
      { value: 'read', label: 'Read Only' },
      { value: 'drafts', label: 'Read + Drafts & Send' },
    ]);
    registerSelect('setThemeTrigger', [
      { value: 'system', label: 'System Preference' },
      { value: 'light', label: 'Light Mode' },
      { value: 'dark', label: 'Dark Mode' },
    ], (val) => {
      if (val === 'light' || val === 'dark') {
        document.documentElement.dataset.theme = val;
        try { window.localStorage.setItem('workspace-theme', val); } catch { /* ignore */ }
      }
    });

    el('mobileMenuBtn')?.addEventListener('click', () => {
      const sb = el('sidebar');
      if (sb?.dataset.open === 'true') closeMobileDrawer();
      else openMobileDrawer();
    });
    el('drawerBackdrop')?.addEventListener('click', closeMobileDrawer);

    el('themeBtn')?.addEventListener('click', () => {
      const next = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
      document.documentElement.dataset.theme = next;
      try { window.localStorage.setItem('workspace-theme', next); } catch { /* ignore */ }
    });

    el('refreshBtn')?.addEventListener('click', () => {
      refreshAll().catch((e) => toast(e.message, 'error'));
    });

    el('logoutBtn')?.addEventListener('click', async () => {
      try {
        await apiFetch('/api/auth/logout', { method: 'POST', body: {} });
      } catch {
        // redirect regardless
      }
      window.location.replace('/login.html');
    });

    el('createKeyForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const input = el('newKeyLabel');
      const label = input.value.trim();
      if (!label) return;
      try {
        const res = await apiFetch('/api/admin/api-keys', { method: 'POST', body: { label } });
        input.value = '';
        setSecretSlot('apikey', res.item.label, res.secret);
        await copyText(res.secret);
        toast('Created and copied new API key.');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    el('oidcForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const body = {
          enabled: el('oidcEnabled').checked,
          issuer_url: el('oidcIssuer').value.trim(),
          client_id: el('oidcClientId').value.trim(),
          client_secret: el('oidcClientSecret').value,
          redirect_uri: el('oidcRedirectUri').value.trim(),
          scopes: el('oidcScopes').value.trim(),
          allowed_users: el('oidcAllowedUsers').value,
          allowed_groups: el('oidcAllowedGroups').value,
          session_idle_ttl_secs: Number(el('oidcIdleTtl').value || 43200),
          session_max_ttl_secs: Number(el('oidcMaxTtl').value || 604800),
        };
        const updated = await apiFetch('/api/admin/oidc', { method: 'PUT', body });
        renderOidc(updated);
        toast('Saved Keycloak SSO settings (live active).');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    el('oidcTestBtn')?.addEventListener('click', async () => {
      try {
        const issuer = el('oidcIssuer').value.trim();
        const res = await apiFetch('/api/admin/oidc/test', { method: 'POST', body: { issuer_url: issuer } });
        toast('Discovery OK · ' + res.jwks_keys + ' JWKS key(s) · PKCE S256: ' + (res.pkce_s256 ? 'Yes' : 'No'));
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    el('oidcResetBtn')?.addEventListener('click', async () => {
      try {
        const reset = await apiFetch('/api/admin/oidc/reset', { method: 'POST', body: {} });
        renderOidc(reset);
        toast('Reset SSO configuration to defaults.');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    el('revokeSessionsBtn')?.addEventListener('click', async () => {
      try {
        await apiFetch('/api/admin/sessions/revoke-all', { method: 'POST', body: {} });
        window.location.replace('/login.html');
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    const rotateDialog = el('confirmRotateMgmtDialog');
    el('rotateMgmtForm')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      rotateDialog?.showModal();
    });
    el('cancelRotateMgmtBtn')?.addEventListener('click', () => rotateDialog?.close());
    el('confirmRotateMgmtBtn')?.addEventListener('click', async () => {
      const btn = el('confirmRotateMgmtBtn');
      btn.disabled = true;
      try {
        await apiFetch('/api/admin/management-key/rotate', {
          method: 'POST',
          body: {
            currentKey: el('currentMgmtKey').value,
            replacementKey: el('replacementMgmtKey').value,
          },
        });
        rotateDialog?.close();
        window.location.replace('/login.html');
      } catch (e) {
        rotateDialog?.close();
        toast(e.message, 'error');
      } finally {
        el('currentMgmtKey').value = '';
        el('replacementMgmtKey').value = '';
        btn.disabled = false;
      }
    });

    el('connectorForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const res = await apiFetch('/api/admin/mcp-connectors', {
          method: 'POST',
          body: {
            name: el('connName').value.trim(),
            hub_url: el('connHubUrl').value.trim(),
            account_alias: el('connAliasTrigger').dataset.value || 'default',
          },
        });
        el('connName').value = '';
        if (res.secret) {
          setSecretSlot('connector', res.item.name + ' Pairing Token', res.secret);
          await copyText(res.secret);
        }
        toast('Paired connector ' + res.item.name + '.');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    el('settingsForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        await apiFetch('/api/admin/settings', {
          method: 'PUT',
          body: {
            workspace_label: el('setWorkspaceLabel').value.trim(),
            public_base_url: el('setPublicUrl').value.trim(),
            default_gmail_mode: el('setGmailModeTrigger').dataset.value || 'read',
            default_theme: el('setThemeTrigger').dataset.value || 'system',
          },
        });
        toast('Saved workspace preferences.');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    const uploadDialog = el('confirmUploadDialog');
    el('uploadForm')?.addEventListener('submit', (ev) => {
      ev.preventDefault();
      uploadDialog?.showModal();
    });
    el('cancelUploadBtn')?.addEventListener('click', () => uploadDialog?.close());
    el('confirmUploadBtn')?.addEventListener('click', async () => {
      const btn = el('confirmUploadBtn');
      btn.disabled = true;
      try {
        const fileInput = el('credentialsFile');
        const file = fileInput.files && fileInput.files[0];
        if (!file) throw new Error('Select a JSON credentials file.');
        if (file.size > 60000) throw new Error('Credentials file exceeds 60 KB limit.');
        const parsed = JSON.parse(await file.text());
        await apiFetch('/api/admin/credentials', { method: 'POST', body: parsed });
        fileInput.value = '';
        uploadDialog?.close();
        toast('Uploaded Google OAuth credentials.');
        await refreshAll();
      } catch (e) {
        uploadDialog?.close();
        toast(e.message, 'error');
      } finally {
        btn.disabled = false;
      }
    });

    el('consentForm')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      try {
        const alias = el('consentAlias').value.trim();
        const gmail = el('gmailSelectTrigger').dataset.value || 'read';
        const res = await apiFetch('/api/admin/consent', { method: 'POST', body: { alias, gmail } });
        const parsed = new URL(res.authUrl);
        if (parsed.protocol !== 'https:' || parsed.hostname !== 'accounts.google.com') {
          throw new Error('Unexpected Google consent endpoint.');
        }
        const authLink = el('authorizeLink');
        authLink.href = parsed.href;
        authLink.hidden = false;
        const tunnelPre = el('tunnelHint');
        const hostHint = window.location.hostname || 'localhost';
        tunnelPre.textContent = 'ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:' + res.callbackPort + ':127.0.0.1:' + res.callbackPort + ' user@' + hostHint;
        tunnelPre.hidden = false;
        toast('Google consent flow started.');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    el('cancelConsentBtn')?.addEventListener('click', async () => {
      try {
        await apiFetch('/api/admin/consent/cancel', { method: 'POST', body: {} });
        el('authorizeLink').hidden = true;
        el('tunnelHint').hidden = true;
        toast('Cancelled Google consent session.');
        await refreshAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    });

    window.addEventListener('hashchange', syncRoute);
    syncRoute();
  }

  initBindings();
  void refreshAll().catch((e) => {
    if (e.message !== 'session_expired') {
      toast(e.message, 'error');
    }
  });
})();
`;

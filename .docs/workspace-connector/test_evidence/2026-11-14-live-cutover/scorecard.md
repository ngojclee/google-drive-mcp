# /w18 Live Cutover Scorecard — `google-workspace-connector`

- **Date (UTC):** `2026-11-14T10:09:48Z`
- **Commit:** `b2ca156` (`master`, strictly 19 connector files staged)
- **Target:** `google-mcp-google-workspace-connector-1` (`portainer-fr4`, Endpoint `4`, Stack `31`, `10.21.4.101:3443`, `gitea.lengoc.me/apps/google-workspace-connector:lnc-latest`)
- **Boundary Preserved:** Only the mTLS gateway sidecar (`connector-rs/`, `Dockerfile.connector`) moved to Rust (`2.0.0.0`). Upstream `google-drive-mcp` (`:3110`), `src/`, `test/`, and `connectors/google-analytics/` remained untouched (`google-drive-mcp` kept identical image ID `sha256:831704f997df...` and `http://10.21.4.101:3110/healthz` HTTP `200`).

## 1. Resource & Build Verification

| Metric | Before (Node 20 Gateway) | After (Rust `axum` + `rustls`) | Delta |
|---|---|---|---|
| Container UID | `1000:1000` | `1000:1000` | Non-root preserved (`/tls/server.key` `0600`) |
| `VmRSS` | `88.20 MiB` (`90,312 KiB`) | `12.86 MiB` (`13,168 KiB`: `12,508 KiB` Rust + `660 KiB` `docker-init`) | **`-85.4%`** (`-75.34 MiB`) |
| Docker Image Size | `127.50 MB` (`127,498,378 B`) | `34.39 MB` (`34,390,813 B`) | **`-73.0%`** (`-93.11 MB`) |
| Binary CLI | — | `google-workspace-connector 2.0.0.0` | PASS |

## 2. Live E2E & Business MCP Checks

- **Live `/health` (`https://10.21.4.101:3443/health`):** HTTP `200` (`{"app":"google-workspace","status":"ok","version":"2.0.0.0"}`)
- **Upstream Sibling `google-drive-mcp` (`http://10.21.4.101:3110/healthz`):** HTTP `200` (`{"ok":true}`)
- **MCP Hub (`business`) Live End-to-End Calls:**
  - `google_workspace__listFolder` `{}` -> Returned live Google Drive folders/files (PASS)
  - `google_workspace__search` `{"query":"test"}` -> Returned live Google Drive search results (PASS)
  - `google_workspace__listCalendars` `{}` -> Forwarded cleanly through Rust mTLS gateway to upstream `google-drive-mcp`; GCP returned upstream API error (`Google Calendar API has not been used in project 597861332966 before or it is disabled`), confirming connector proxy & mTLS path operate normally.

## 3. Rollback & Soak Plan

- Rollback tag preserved on `10.21.4.101`: `google-workspace-connector:rollback-20261114`
- Legacy Node Dockerfile backup retained: `Dockerfile.connector.node` (`2026-11-21`+ before pruning).

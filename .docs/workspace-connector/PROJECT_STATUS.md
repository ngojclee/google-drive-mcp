# Project Status — `google-workspace-connector` (in `google-drive-mcp`)

- **Updated:** `2026-11-14`
- **Active Branch / Commit:** `master` (`b2ca156`)
- **Production Stack:** `portainer-fr4` (`10.21.4.101`), Stack `31` (`google-workspace-connector` `:3443` mTLS gateway -> upstream `google-drive-mcp` `:3110`)
- **Architecture Status:** **Wave 2 Rust Gateway Migration Complete (`connector-rs/` Rust + `google-drive-mcp` Node upstream)**
  - `google-workspace-connector`: Rust (`axum` + `rustls`, `2.0.0.0`), UID `1000`, `VmRSS 12.86 MiB` (`-85.4%`), image `34.39 MB` (`-73.0%`).
  - `google-drive-mcp` (`:3110` Node 20 `googleapis`): Untouched sibling (`http://10.21.4.101:3110/healthz` `200`). Optional low-priority future target only if Google SDK porting is desired.
- **Latest Live Verification:** [test_evidence/2026-11-14-live-cutover/scorecard.md](test_evidence/2026-11-14-live-cutover/scorecard.md)
- **Next Gate:** 7-day soak ending `2026-11-21`, then prune `google-workspace-connector:rollback-20261114` & `Dockerfile.connector.node`.

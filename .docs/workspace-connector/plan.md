# Plan — google-workspace-connector Rust Migration (Track M)

## Goal
Replace the Node.js `google-workspace-connector` (`:3443`) container with a slim Rust `axum-server` (`tls-rustls`) binary (`v2.0.0.0`) running as `USER 1000:1000`, preserving `100%` of HMAC `v3`/`v4`, closed catalog policy, TLS, secret redaction, and stateless MCP proxy contracts to `google-drive-mcp` (`:3110`).

## Constraints
- Never modify or commit dirty pre-existing upstream files in `google-drive-mcp` (`src/*`, `test/*`, `Dockerfile`, `package.json`, `.dockerignore`, `deploy/*`).
- Preserve original Node connector Dockerfile in `Dockerfile.connector.node` (byte-identical backup) and tag live image `:rollback-20261114` before cutover.
- Runtime container must run as `USER 1000:1000` so read-only `/tls/server.key` (`1000:1000`, mode `0600`) remains readable without host permission changes.

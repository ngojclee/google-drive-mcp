# Task Tracker — google-workspace-connector Rust Migration

- [x] Phase 1: Baseline captured (`127.50 MB` image, `61.20 MiB` RAM, `/tls/server.key` `1000:1000 0600`).
- [x] Phase 2: Backed up `Dockerfile.connector` -> `Dockerfile.connector.node`, implemented `connector-rs/` (`v2.0.0.0`) with unit/integration tests, wrote multi-stage `Dockerfile.connector` (`USER 1000:1000`, `--healthcheck`, `--version`, anti-stub cache invalidation) and `Dockerfile.connector.dockerignore`.
- [ ] Phase 3: Build & test on `10.21.4.101` + `reviewer-kai` audit.
- [ ] Phase 4: Tag rollback image, push `:2.0.0-rust` + `:lnc-latest` to `gitea.lengoc.me`, recreate ONLY `google-workspace-connector` (`--no-deps`), run `/w18` + live `google_workspace__*` MCP check.

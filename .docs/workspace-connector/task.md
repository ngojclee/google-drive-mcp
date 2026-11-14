# Task Tracker — google-workspace-connector Rust Migration

- [x] Phase 1: Baseline captured (`127.50 MB` image, `90,312 KiB` / `88.20 MiB` RSS pre-cutover, `/tls/server.key` `1000:1000 0600`).
- [x] Phase 2: Backed up `Dockerfile.connector` -> `Dockerfile.connector.node`, implemented `connector-rs/` (`v2.0.0.0`) with unit/integration tests, wrote multi-stage `Dockerfile.connector` (`USER 1000:1000`, `--healthcheck`, `--version`, anti-stub cache invalidation) and `Dockerfile.connector.dockerignore`.
- [x] Phase 3: Build & test on `10.21.4.101` + `reviewer-kai` audit.
- [x] Phase 4: Tagged `google-workspace-connector:rollback-20261114`, pushed `gitea.lengoc.me/apps/google-workspace-connector:{2.0.0.0,lnc-latest}`, recreated Stack `31` (`google-drive-mcp` `:3110` untouched), verified `/w18` (`12.86 MiB` RSS, `-85.4%`, live `google_workspace__listFolder` & `search` PASS).

//! Google Workspace Connector — pure-async Rust TLS MCP proxy for Business MCP Hub.
//!
//! Replaces the Node.js Layer-2 connector (`:3443`) while keeping Layer-1
//! `google-drive-mcp` (`:3110`) completely untouched.

pub mod config;
pub mod healthcheck;
pub mod policy;
pub mod redact;
pub mod security;
pub mod server;
pub mod upstream;

/// Four-part LuxeClaw version embedded from `connector-rs/VERSION`.
pub const VERSION: &str = "2.0.1.0";

/// Cargo package semver (`2.0.1`).
pub const PKG_VERSION: &str = env!("CARGO_PKG_VERSION");

/// Default Hub audience for Google Workspace delegated requests.
pub const DEFAULT_AUDIENCE: &str = "google-workspace";

/// Install the process-level `rustls` ring crypto provider idempotently.
///
/// Required by `axum-server` (`tls-rustls-no-provider`) and `tokio-rustls` so
/// the entire binary shares a single `ring` TLS backend with zero `aws-lc-sys` bloat.
pub fn ensure_crypto_provider() {
    let _ = rustls::crypto::ring::default_provider().install_default();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn embedded_version_matches_constant() {
        assert_eq!(include_str!("../VERSION").trim(), VERSION);
        assert_eq!(PKG_VERSION, "2.0.1");
    }
}

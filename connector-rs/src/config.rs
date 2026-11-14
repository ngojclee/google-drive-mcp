//! Environment and `*_FILE` secret/configuration loading with Node connector parity.

use std::collections::{HashMap, HashSet};
use std::fmt;
use std::path::PathBuf;

use url::Url;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::DEFAULT_AUDIENCE;

pub const DEFAULT_UPSTREAM_URL: &str = "http://google-drive-mcp:3110/mcp";
pub const DEFAULT_BIND_HOST: &str = "0.0.0.0";
pub const DEFAULT_BIND_PORT: u16 = 3443;
pub const DEFAULT_TLS_CERT_PATH: &str = "/tls/server.crt";
pub const DEFAULT_TLS_KEY_PATH: &str = "/tls/server.key";
pub const DEFAULT_TLS_CA_PATH: &str = "/tls/ca.crt";
pub const MIN_SECRET_LEN: usize = 32;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ConfigError(pub &'static str);

impl fmt::Display for ConfigError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for ConfigError {}

/// Snapshot of process environment variables (allows deterministic, race-free unit tests).
#[derive(Debug, Clone, Default)]
pub struct EnvMap(HashMap<String, String>);

impl EnvMap {
    pub fn from_process() -> Self {
        Self(std::env::vars().collect())
    }

    pub fn from_pairs<K, V, I>(pairs: I) -> Self
    where
        K: Into<String>,
        V: Into<String>,
        I: IntoIterator<Item = (K, V)>,
    {
        Self(pairs.into_iter().map(|(k, v)| (k.into(), v.into())).collect())
    }

    pub fn get(&self, key: &str) -> Option<&str> {
        self.0.get(key).map(String::as_str)
    }
}

/// Read an optional string value supporting `<NAME>_FILE` (trimmed file path) or `<NAME>`,
/// returning the trimmed string if set. If `<NAME>_FILE` is set and non-empty after trimming,
/// reading that file is mandatory and fails closed on I/O errors.
pub fn read_env_or_file(env: &EnvMap, names: &[&str]) -> Result<Option<String>, ConfigError> {
    for &name in names {
        let file_key = format!("{name}_FILE");
        if let Some(raw_file) = env.get(&file_key) {
            let file_path = raw_file.trim();
            if !file_path.is_empty() {
                let content = std::fs::read_to_string(file_path)
                    .map_err(|_| ConfigError("secret or config file unreadable"))?;
                return Ok(Some(content.trim().to_string()));
            }
        }
        if let Some(raw_val) = env.get(name) {
            let trimmed = raw_val.trim();
            if !trimmed.is_empty() {
                return Ok(Some(trimmed.to_string()));
            }
        }
    }
    Ok(None)
}

/// Read a mandatory secret (`>= 32` bytes after trimming) from `<NAME>_FILE` or `<NAME>`.
pub fn read_required_secret(env: &EnvMap, names: &[&str]) -> Result<String, ConfigError> {
    let val = read_env_or_file(env, names)?
        .ok_or(ConfigError("missing required credential"))?;
    if val.len() < MIN_SECRET_LEN {
        return Err(ConfigError("credential shorter than 32 characters"));
    }
    Ok(val)
}

/// Validate upstream MCP HTTP(S) URL matching `src/connector/server.ts` exactly:
/// must use `http:` or `https:`, have a host, and contain no username, password, query, or hash.
pub fn validate_upstream_url(raw: &str) -> Result<Url, ConfigError> {
    let trimmed = raw.trim();
    let parsed = Url::parse(trimmed).map_err(|_| ConfigError("invalid upstream URL"))?;
    if !matches!(parsed.scheme(), "http" | "https")
        || parsed.host_str().is_none()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err(ConfigError("invalid upstream URL"));
    }
    Ok(parsed)
}

fn parse_port(raw: Option<String>, default: u16) -> Result<u16, ConfigError> {
    match raw {
        None => Ok(default),
        Some(s) => {
            let port: u16 = s.trim().parse().map_err(|_| ConfigError("invalid PORT"))?;
            if port == 0 {
                return Err(ConfigError("PORT out of range"));
            }
            Ok(port)
        }
    }
}

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
pub struct ConnectorCredentials {
    pub pairing_token: String,
    pub delegation_secret: String,
    pub upstream_token: String,
}

impl fmt::Debug for ConnectorCredentials {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("ConnectorCredentials")
            .field("pairing_token", &"[REDACTED]")
            .field("delegation_secret", &"[REDACTED]")
            .field("upstream_token", &"[REDACTED]")
            .finish()
    }
}

#[derive(Debug, Clone)]
pub struct ConnectorConfig {
    pub credentials: ConnectorCredentials,
    pub audience: String,
    pub account: String,
    pub upstream_url: Url,
    pub bind_host: String,
    pub bind_port: u16,
    pub tls_cert_path: PathBuf,
    pub tls_key_path: PathBuf,
    pub tls_ca_path: PathBuf,
    pub upstream_ca_path: Option<PathBuf>,
}

impl ConnectorConfig {
    pub fn from_env() -> Result<Self, ConfigError> {
        Self::from_map(&EnvMap::from_process())
    }

    pub fn from_map(env: &EnvMap) -> Result<Self, ConfigError> {
        let pairing_token = read_required_secret(
            env,
            &["GOOGLE_CONNECTOR_PAIRING_TOKEN", "CONNECTOR_BEARER"],
        )?;
        let delegation_secret = read_required_secret(
            env,
            &["GOOGLE_CONNECTOR_DELEGATION_SECRET", "DELEGATION_SECRET"],
        )?;
        let upstream_token = read_required_secret(
            env,
            &[
                "GOOGLE_CONNECTOR_UPSTREAM_TOKEN",
                "CONNECTOR_UPSTREAM_TOKEN",
            ],
        )?;

        let mut distinct = HashSet::with_capacity(3);
        distinct.insert(pairing_token.as_str());
        distinct.insert(delegation_secret.as_str());
        distinct.insert(upstream_token.as_str());
        if distinct.len() != 3 {
            return Err(ConfigError("distinct credentials required"));
        }

        let account = read_env_or_file(
            env,
            &["GOOGLE_CONNECTOR_ACCOUNT", "CONNECTOR_ACCOUNT"],
        )?
        .filter(|s| !s.is_empty())
        .ok_or(ConfigError("pinned account required"))?;

        let audience = read_env_or_file(
            env,
            &["GOOGLE_CONNECTOR_AUDIENCE", "CONNECTOR_AUDIENCE"],
        )?
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_AUDIENCE.to_string());

        let upstream_raw = read_env_or_file(
            env,
            &["GOOGLE_CONNECTOR_UPSTREAM_URL", "UPSTREAM_URL"],
        )?
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_UPSTREAM_URL.to_string());
        let upstream_url = validate_upstream_url(&upstream_raw)?;

        let bind_host = env
            .get("GOOGLE_CONNECTOR_HOST")
            .or_else(|| env.get("HOST"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_BIND_HOST)
            .to_string();

        let port_raw = env
            .get("GOOGLE_CONNECTOR_PORT")
            .or_else(|| env.get("PORT"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);
        let bind_port = parse_port(port_raw, DEFAULT_BIND_PORT)?;

        let tls_cert_path = PathBuf::from(
            env.get("GOOGLE_CONNECTOR_TLS_CERT")
                .or_else(|| env.get("TLS_CERT_PATH"))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_TLS_CERT_PATH),
        );

        let tls_key_path = PathBuf::from(
            env.get("GOOGLE_CONNECTOR_TLS_KEY")
                .or_else(|| env.get("TLS_KEY_PATH"))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_TLS_KEY_PATH),
        );

        let tls_ca_path = PathBuf::from(
            env.get("GOOGLE_CONNECTOR_TLS_CA")
                .or_else(|| env.get("TLS_CA_PATH"))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_TLS_CA_PATH),
        );

        let upstream_ca_path = env
            .get("GOOGLE_CONNECTOR_UPSTREAM_CA")
            .or_else(|| env.get("UPSTREAM_CA_PATH"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from);

        Ok(Self {
            credentials: ConnectorCredentials {
                pairing_token,
                delegation_secret,
                upstream_token,
            },
            audience,
            account,
            upstream_url,
            bind_host,
            bind_port,
            tls_cert_path,
            tls_key_path,
            tls_ca_path,
            upstream_ca_path,
        })
    }

    pub fn new_direct(
        pairing_token: &str,
        delegation_secret: &str,
        upstream_token: &str,
        audience: &str,
        upstream: &str,
        account: &str,
    ) -> Result<Self, ConfigError> {
        let token = pairing_token.trim();
        let secret = delegation_secret.trim();
        let up_tok = upstream_token.trim();
        let acc = account.trim();
        let aud = audience.trim();
        if token.is_empty() || secret.is_empty() || up_tok.is_empty() || acc.is_empty() || aud.is_empty() {
            return Err(ConfigError("distinct credentials and pinned account required"));
        }
        let mut distinct = HashSet::with_capacity(3);
        distinct.insert(token);
        distinct.insert(secret);
        distinct.insert(up_tok);
        if distinct.len() != 3 {
            return Err(ConfigError("distinct credentials and pinned account required"));
        }
        let upstream_url = validate_upstream_url(upstream)?;
        Ok(Self {
            credentials: ConnectorCredentials {
                pairing_token: token.to_string(),
                delegation_secret: secret.to_string(),
                upstream_token: up_tok.to_string(),
            },
            audience: aud.to_string(),
            account: acc.to_string(),
            upstream_url,
            bind_host: DEFAULT_BIND_HOST.to_string(),
            bind_port: DEFAULT_BIND_PORT,
            tls_cert_path: PathBuf::from(DEFAULT_TLS_CERT_PATH),
            tls_key_path: PathBuf::from(DEFAULT_TLS_KEY_PATH),
            tls_ca_path: PathBuf::from(DEFAULT_TLS_CA_PATH),
            upstream_ca_path: None,
        })
    }

    pub fn secret_values(&self) -> [&str; 3] {
        [
            self.credentials.pairing_token.as_str(),
            self.credentials.delegation_secret.as_str(),
            self.credentials.upstream_token.as_str(),
        ]
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOK: &str = "pairing-secret-for-synthetic-tests-only";
    const SEC: &str = "delegation-secret-for-synthetic-tests-only";
    const UP: &str = "upstream-secret-for-synthetic-tests-only";

    #[test]
    fn loads_secrets_from_trimmed_file_paths_and_aliases() {
        let dir = tempfile::tempdir().unwrap();
        let tok_file = dir.path().join("pairing.secret");
        let sec_file = dir.path().join("delegation.secret");
        let up_file = dir.path().join("upstream.secret");

        std::fs::write(&tok_file, format!("  {TOK}\n")).unwrap();
        std::fs::write(&sec_file, format!("{SEC}\r\n")).unwrap();
        std::fs::write(&up_file, format!("\t{UP}  ")).unwrap();

        let padded_tok_path = format!("  {} \n", tok_file.display());
        let env = EnvMap::from_pairs([
            ("CONNECTOR_BEARER_FILE", padded_tok_path.as_str()),
            ("DELEGATION_SECRET_FILE", sec_file.to_str().unwrap()),
            ("GOOGLE_CONNECTOR_UPSTREAM_TOKEN_FILE", up_file.to_str().unwrap()),
            ("GOOGLE_CONNECTOR_ACCOUNT", "  work-alias  "),
            ("TLS_CERT_PATH", " /custom/tls/server.crt "),
            ("TLS_KEY_PATH", " /custom/tls/server.key "),
            ("PORT", "4443"),
        ]);

        let cfg = ConnectorConfig::from_map(&env).unwrap();
        assert_eq!(cfg.credentials.pairing_token, TOK);
        assert_eq!(cfg.credentials.delegation_secret, SEC);
        assert_eq!(cfg.credentials.upstream_token, UP);
        assert_eq!(cfg.account, "work-alias");
        assert_eq!(cfg.audience, "google-workspace");
        assert_eq!(cfg.bind_port, 4443);
        assert_eq!(cfg.tls_cert_path, PathBuf::from("/custom/tls/server.crt"));
        assert_eq!(cfg.tls_key_path, PathBuf::from("/custom/tls/server.key"));

        let debug_repr = format!("{cfg:?}");
        assert!(!debug_repr.contains(TOK));
        assert!(!debug_repr.contains(SEC));
        assert!(!debug_repr.contains(UP));
    }

    #[test]
    fn rejects_short_duplicate_or_missing_credentials_and_bad_upstream_urls() {
        // Short secret (< 32 chars)
        let short_env = EnvMap::from_pairs([
            ("GOOGLE_CONNECTOR_PAIRING_TOKEN", "too-short"),
            ("GOOGLE_CONNECTOR_DELEGATION_SECRET", SEC),
            ("GOOGLE_CONNECTOR_UPSTREAM_TOKEN", UP),
            ("GOOGLE_CONNECTOR_ACCOUNT", "pinned"),
        ]);
        assert!(ConnectorConfig::from_map(&short_env).is_err());

        // Duplicate secrets
        let dup_env = EnvMap::from_pairs([
            ("GOOGLE_CONNECTOR_PAIRING_TOKEN", TOK),
            ("GOOGLE_CONNECTOR_DELEGATION_SECRET", TOK),
            ("GOOGLE_CONNECTOR_UPSTREAM_TOKEN", UP),
            ("GOOGLE_CONNECTOR_ACCOUNT", "pinned"),
        ]);
        assert!(ConnectorConfig::from_map(&dup_env).is_err());

        // Missing account
        let no_acc_env = EnvMap::from_pairs([
            ("GOOGLE_CONNECTOR_PAIRING_TOKEN", TOK),
            ("GOOGLE_CONNECTOR_DELEGATION_SECRET", SEC),
            ("GOOGLE_CONNECTOR_UPSTREAM_TOKEN", UP),
        ]);
        assert!(ConnectorConfig::from_map(&no_acc_env).is_err());

        // Invalid upstream URLs (credentials, query, hash, non-http scheme)
        for bad in [
            "ftp://google-drive-mcp:3110/mcp",
            "http://user:pass@google-drive-mcp:3110/mcp",
            "http://google-drive-mcp:3110/mcp?foo=bar",
            "http://google-drive-mcp:3110/mcp#frag",
        ] {
            assert!(validate_upstream_url(bad).is_err(), "expected {bad} to fail");
        }
        assert!(validate_upstream_url("http://google-drive-mcp:3110/mcp").is_ok());
        assert!(validate_upstream_url("https://127.0.0.1:3110/mcp").is_ok());
    }
}

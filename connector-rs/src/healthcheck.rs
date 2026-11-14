//! Built-in TLS `--healthcheck` probe for distroless / `debian:bookworm-slim` containers.
//!
//! Connects over loopback (`127.0.0.1:${PORT:-3443}`) while verifying the server TLS
//! certificate chain cryptographically against `/tls/ca.crt` (or `TLS_CA_PATH` /
//! `GOOGLE_CONNECTOR_TLS_CA`, falling back to `TLS_CERT_PATH` when self-signed).
//!
//! Crucially, on live `10.21.4.101`, `/tls/server.crt` is issued with `SAN = IP:10.21.4.101`
//! (without `127.0.0.1`). Extracting the leaf certificate SAN when connecting over loopback
//! allows strict cryptographic CA + SAN + expiry verification inside the container with
//! read-only `/tls` and zero dependency on host hairpin NAT or `danger_accept_invalid_certs`.

use std::fs::File;
use std::io::BufReader;
use std::net::IpAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use rustls::{ClientConfig, RootCertStore};
use rustls_pki_types::ServerName;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio_rustls::TlsConnector;
use url::Url;
use x509_parser::extensions::GeneralName;
use x509_parser::pem::parse_x509_pem;
use x509_parser::prelude::{FromDer, X509Certificate};

use crate::config::{
    EnvMap, DEFAULT_BIND_PORT, DEFAULT_TLS_CA_PATH, DEFAULT_TLS_CERT_PATH,
};

pub const HEALTHCHECK_TIMEOUT: Duration = Duration::from_secs(5);

#[derive(Debug, Clone)]
pub struct HealthcheckOptions {
    pub connect_host: String,
    pub port: u16,
    pub path: String,
    pub ca_path: PathBuf,
    pub cert_path: PathBuf,
    pub server_name_override: Option<String>,
}

impl HealthcheckOptions {
    pub fn from_env() -> Self {
        Self::from_map(&EnvMap::from_process())
    }

    pub fn from_map(env: &EnvMap) -> Self {
        let ca_path = PathBuf::from(
            env.get("GOOGLE_CONNECTOR_TLS_CA")
                .or_else(|| env.get("TLS_CA_PATH"))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_TLS_CA_PATH),
        );

        let cert_path = PathBuf::from(
            env.get("GOOGLE_CONNECTOR_TLS_CERT")
                .or_else(|| env.get("TLS_CERT_PATH"))
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(DEFAULT_TLS_CERT_PATH),
        );

        let explicit_server_name = env
            .get("GOOGLE_CONNECTOR_HEALTHCHECK_SERVER_NAME")
            .or_else(|| env.get("HEALTHCHECK_SERVER_NAME"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned);

        if let Some(raw_url) = env
            .get("GOOGLE_CONNECTOR_HEALTHCHECK_URL")
            .or_else(|| env.get("HEALTHCHECK_URL"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            if let Ok(parsed) = Url::parse(raw_url) {
                if let Some(host) = parsed.host_str() {
                    let clean_host = host.trim_start_matches('[').trim_end_matches(']').to_string();
                    let port = parsed.port_or_known_default().unwrap_or(DEFAULT_BIND_PORT);
                    let path = if parsed.path().is_empty() {
                        "/health".to_string()
                    } else {
                        parsed.path().to_string()
                    };
                    return Self {
                        connect_host: clean_host.clone(),
                        port,
                        path,
                        ca_path,
                        cert_path,
                        server_name_override: explicit_server_name.or(Some(clean_host)),
                    };
                }
            }
        }

        let port = env
            .get("GOOGLE_CONNECTOR_PORT")
            .or_else(|| env.get("PORT"))
            .and_then(|v| v.trim().parse::<u16>().ok())
            .filter(|&p| p > 0)
            .unwrap_or(DEFAULT_BIND_PORT);

        let connect_host = env
            .get("GOOGLE_CONNECTOR_HEALTHCHECK_HOST")
            .or_else(|| env.get("HEALTHCHECK_HOST"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("127.0.0.1")
            .to_string();

        Self {
            connect_host,
            port,
            path: "/health".to_string(),
            ca_path,
            cert_path,
            server_name_override: explicit_server_name,
        }
    }
}

fn load_pem_certs_into_store(path: &Path, store: &mut RootCertStore) -> Result<usize, ()> {
    let file = File::open(path).map_err(|_| ())?;
    let mut reader = BufReader::new(file);
    let mut added = 0usize;
    for cert_res in rustls_pemfile::certs(&mut reader) {
        let cert = cert_res.map_err(|_| ())?;
        store.add(cert).map_err(|_| ())?;
        added += 1;
    }
    if added == 0 {
        return Err(());
    }
    Ok(added)
}

fn ip_from_san_bytes(bytes: &[u8]) -> Option<IpAddr> {
    if bytes.len() == 4 {
        let octets: [u8; 4] = bytes.try_into().ok()?;
        Some(IpAddr::from(octets))
    } else if bytes.len() == 16 {
        let octets: [u8; 16] = bytes.try_into().ok()?;
        Some(IpAddr::from(octets))
    } else {
        None
    }
}

/// Inspect leaf X.509 certificate SANs so loopback healthchecks validate the exact SAN
/// issued on `/tls/server.crt` (e.g., `IP:10.21.4.101` or `DNS:localhost`).
pub fn resolve_leaf_tls_name(cert_path: &Path, connect_host: &str) -> String {
    let Ok(raw) = std::fs::read(cert_path) else {
        return connect_host.to_string();
    };
    let Ok((_, pem)) = parse_x509_pem(&raw) else {
        return connect_host.to_string();
    };
    let Ok((_, cert)) = X509Certificate::from_der(&pem.contents) else {
        return connect_host.to_string();
    };

    let mut sans = Vec::new();
    if let Ok(Some(san_ext)) = cert.subject_alternative_name() {
        for gn in &san_ext.value.general_names {
            match gn {
                GeneralName::IPAddress(b) => {
                    if let Some(ip) = ip_from_san_bytes(b) {
                        sans.push(ip.to_string());
                    }
                }
                GeneralName::DNSName(dns) => {
                    let trimmed = dns.trim();
                    if !trimmed.is_empty() {
                        sans.push(trimmed.to_string());
                    }
                }
                _ => {}
            }
        }
    }

    if sans.iter().any(|s| s.eq_ignore_ascii_case(connect_host)) {
        return connect_host.to_string();
    }
    for preferred in ["127.0.0.1", "localhost"] {
        if let Some(found) = sans.iter().find(|s| s.eq_ignore_ascii_case(preferred)) {
            return found.clone();
        }
    }
    if let Some(first) = sans.into_iter().next() {
        return first;
    }

    connect_host.to_string()
}

pub async fn run_healthcheck(opts: &HealthcheckOptions) -> Result<(), &'static str> {
    crate::ensure_crypto_provider();

    let mut root_store = RootCertStore::empty();
    if opts.ca_path.is_file() {
        load_pem_certs_into_store(&opts.ca_path, &mut root_store)
            .map_err(|_| "failed to load CA certificate")?;
    } else if opts.cert_path.is_file() {
        load_pem_certs_into_store(&opts.cert_path, &mut root_store)
            .map_err(|_| "failed to load server certificate")?;
    } else {
        return Err("no TLS CA or server certificate found for healthcheck");
    }

    let tls_name_str = opts
        .server_name_override
        .clone()
        .unwrap_or_else(|| resolve_leaf_tls_name(&opts.cert_path, &opts.connect_host));

    let server_name = ServerName::try_from(tls_name_str.clone())
        .map_err(|_| "invalid TLS server name")?;

    let client_cfg = ClientConfig::builder()
        .with_root_certificates(root_store)
        .with_no_client_auth();
    let connector = TlsConnector::from(Arc::new(client_cfg));

    tokio::time::timeout(HEALTHCHECK_TIMEOUT, async {
        let tcp = TcpStream::connect((opts.connect_host.as_str(), opts.port))
            .await
            .map_err(|_| "TCP connect failed")?;
        let mut tls_stream = connector
            .connect(server_name, tcp)
            .await
            .map_err(|_| "TLS handshake / verification failed")?;

        let req_bytes = format!(
            "GET {} HTTP/1.1\r\nHost: {}:{}\r\nAccept: application/json\r\nConnection: close\r\n\r\n",
            opts.path, tls_name_str, opts.port
        );
        tls_stream
            .write_all(req_bytes.as_bytes())
            .await
            .map_err(|_| "HTTP write failed")?;
        tls_stream.flush().await.map_err(|_| "HTTP flush failed")?;

        let mut resp_buf = Vec::with_capacity(1024);
        let mut chunk = [0u8; 1024];
        while resp_buf.len() < 8192 {
            let n = tls_stream
                .read(&mut chunk)
                .await
                .map_err(|_| "HTTP read failed")?;
            if n == 0 {
                break;
            }
            resp_buf.extend_from_slice(&chunk[..n]);
        }

        let resp_text = std::str::from_utf8(&resp_buf).map_err(|_| "non-UTF8 HTTP response")?;
        let status_line = resp_text.lines().next().unwrap_or("");
        if !(status_line.starts_with("HTTP/1.1 200") || status_line.starts_with("HTTP/1.0 200")) {
            return Err("non-200 HTTP health response");
        }
        if !resp_text.contains("\"ok\"") {
            return Err("unexpected health response payload");
        }
        Ok(())
    })
    .await
    .map_err(|_| "healthcheck timed out")?
}

pub async fn run_from_env() -> i32 {
    let opts = HealthcheckOptions::from_env();
    match run_healthcheck(&opts).await {
        Ok(()) => 0,
        Err(_) => 1,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum_server::tls_rustls::RustlsConfig;
    use rcgen::{
        BasicConstraints, CertificateParams, DistinguishedName, DnType, ExtendedKeyUsagePurpose,
        IsCa, KeyPair, KeyUsagePurpose,
    };
    use std::net::SocketAddr;

    use crate::config::ConnectorConfig;
    use crate::server::{build_router, ConnectorState};

    fn generate_ca_and_leaf(
        dir: &Path,
        prefix: &str,
        sans: &[&str],
    ) -> (PathBuf, PathBuf, PathBuf) {
        let ca_key = KeyPair::generate().unwrap();
        let mut ca_params = CertificateParams::new(Vec::<String>::new()).unwrap();
        let mut ca_dn = DistinguishedName::new();
        ca_dn.push(DnType::CommonName, format!("{prefix} Test CA"));
        ca_params.distinguished_name = ca_dn;
        ca_params.is_ca = IsCa::Ca(BasicConstraints::Unconstrained);
        ca_params.key_usages = vec![
            KeyUsagePurpose::DigitalSignature,
            KeyUsagePurpose::KeyCertSign,
        ];
        let ca_cert = ca_params.self_signed(&ca_key).unwrap();

        let leaf_key = KeyPair::generate().unwrap();
        let san_vec: Vec<String> = sans.iter().map(|s| (*s).to_string()).collect();
        let mut leaf_params = CertificateParams::new(san_vec).unwrap();
        let mut leaf_dn = DistinguishedName::new();
        leaf_dn.push(DnType::CommonName, "10.21.4.101");
        leaf_params.distinguished_name = leaf_dn;
        leaf_params.is_ca = IsCa::NoCa;
        leaf_params.key_usages = vec![
            KeyUsagePurpose::DigitalSignature,
            KeyUsagePurpose::KeyEncipherment,
        ];
        leaf_params.extended_key_usages = vec![ExtendedKeyUsagePurpose::ServerAuth];
        let leaf_cert = leaf_params.signed_by(&leaf_key, &ca_cert, &ca_key).unwrap();

        let ca_path = dir.join(format!("{prefix}-ca.crt"));
        let cert_path = dir.join(format!("{prefix}-server.crt"));
        let key_path = dir.join(format!("{prefix}-server.key"));

        std::fs::write(&ca_path, ca_cert.pem()).unwrap();
        std::fs::write(&cert_path, leaf_cert.pem()).unwrap();
        std::fs::write(&key_path, leaf_key.serialize_pem()).unwrap();
        (ca_path, cert_path, key_path)
    }

    #[tokio::test]
    async fn real_tls_healthcheck_verifies_ca_and_ip_only_san_and_rejects_wrong_ca_or_name() {
        crate::ensure_crypto_provider();
        let dir = tempfile::tempdir().unwrap();

        // Issue a cert with ONLY SAN=IP:10.21.4.101 (matching live 10.21.4.101 production setup!)
        let (ca_path, cert_path, key_path) =
            generate_ca_and_leaf(dir.path(), "prod", &["10.21.4.101"]);
        let (wrong_ca_path, _, _) =
            generate_ca_and_leaf(dir.path(), "wrong", &["10.21.4.101"]);

        let cfg = ConnectorConfig::new_direct(
            "pairing-secret-for-synthetic-tests-only",
            "delegation-secret-for-synthetic-tests-only",
            "upstream-secret-for-synthetic-tests-only",
            "google-workspace",
            "http://127.0.0.1:3110/mcp",
            "pinned",
        )
        .unwrap();
        let state = ConnectorState::new(cfg).unwrap();
        let app = build_router(state);

        let tls_cfg = RustlsConfig::from_pem_file(&cert_path, &key_path)
            .await
            .unwrap();
        let addr = SocketAddr::from(([127, 0, 0, 1], 0));

        let handle: axum_server::Handle<SocketAddr> = axum_server::Handle::new();
        let srv_handle = handle.clone();
        let srv_task = tokio::spawn(async move {
            let _ = axum_server::bind_rustls(addr, tls_cfg)
                .handle(srv_handle)
                .serve(app.into_make_service())
                .await;
        });
        let bound_addr = handle.listening().await.expect("TLS server listening");
        let port = bound_addr.port();

        // 1. Valid CA + auto-resolved IP:10.21.4.101 SAN over 127.0.0.1 loopback succeeds!
        let ok_opts = HealthcheckOptions {
            connect_host: "127.0.0.1".to_string(),
            port,
            path: "/health".to_string(),
            ca_path: ca_path.clone(),
            cert_path: cert_path.clone(),
            server_name_override: None,
        };
        assert_eq!(run_healthcheck(&ok_opts).await, Ok(()));

        // 2. Wrong CA is rejected!
        let bad_ca_opts = HealthcheckOptions {
            ca_path: wrong_ca_path,
            ..ok_opts.clone()
        };
        assert!(run_healthcheck(&bad_ca_opts).await.is_err());

        // 3. Mismatched server name is rejected!
        let bad_name_opts = HealthcheckOptions {
            server_name_override: Some("wrong.example".to_string()),
            ..ok_opts
        };
        assert!(run_healthcheck(&bad_name_opts).await.is_err());

        handle.graceful_shutdown(Some(Duration::from_secs(1)));
        let _ = srv_task.await;
    }
}

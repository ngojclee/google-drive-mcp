//! Binary entrypoint for `google-workspace-connector` (`:3443` HTTPS).
//!
//! CLI flags:
//! - `--version` / `-V`: prints `google-workspace-connector <VERSION>` and exits `0`.
//! - `--healthcheck`: verifies TLS `/health` against `/tls/ca.crt` (if present) and exits `0`/`1`.

use std::net::{SocketAddr, ToSocketAddrs};
use std::time::Duration;

use axum_server::tls_rustls::RustlsConfig;
use axum_server::Handle;

use google_workspace_connector::config::ConnectorConfig;
use google_workspace_connector::server::{build_router, ConnectorState};
use google_workspace_connector::{ensure_crypto_provider, healthcheck, VERSION};

async fn wait_for_shutdown_signal() {
    #[cfg(unix)]
    {
        use tokio::signal::unix::{signal, SignalKind};
        let mut sigterm = signal(SignalKind::terminate()).expect("install SIGTERM handler");
        tokio::select! {
            _ = tokio::signal::ctrl_c() => {}
            _ = sigterm.recv() => {}
        }
    }
    #[cfg(not(unix))]
    {
        let _ = tokio::signal::ctrl_c().await;
    }
}

async fn run_server() -> Result<(), ()> {
    let cfg = ConnectorConfig::from_env().map_err(|_| ())?;

    let tls_config = RustlsConfig::from_pem_file(&cfg.tls_cert_path, &cfg.tls_key_path)
        .await
        .map_err(|_| ())?;

    let bind_target = format!("{}:{}", cfg.bind_host, cfg.bind_port);
    let addr: SocketAddr = bind_target
        .to_socket_addrs()
        .map_err(|_| ())?
        .next()
        .ok_or(())?;

    let state = ConnectorState::new(cfg).map_err(|_| ())?;
    let app = build_router(state);

    let handle: Handle<SocketAddr> = Handle::new();
    let shutdown_handle = handle.clone();
    tokio::spawn(async move {
        wait_for_shutdown_signal().await;
        shutdown_handle.graceful_shutdown(Some(Duration::from_secs(25)));
    });

    axum_server::bind_rustls(addr, tls_config)
        .handle(handle)
        .serve(app.into_make_service())
        .await
        .map_err(|_| ())
}

#[tokio::main]
async fn main() {
    ensure_crypto_provider();

    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.iter().any(|a| a == "--version" || a == "-V") {
        println!("google-workspace-connector {VERSION}");
        std::process::exit(0);
    }
    if args.iter().any(|a| a == "--healthcheck") {
        std::process::exit(healthcheck::run_from_env().await);
    }

    if run_server().await.is_err() {
        eprintln!("Connector startup failed; check credentials and TLS files");
        std::process::exit(1);
    }
}

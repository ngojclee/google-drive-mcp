//! Stateless per-operation MCP Streamable HTTP client to upstream `google-drive-mcp` (`:3110/mcp`).
//!
//! Matches `src/connector/server.ts` lines 38-75 & 83:
//! - Fresh MCP session (`initialize` -> `notifications/initialized` -> op -> `DELETE`) per call
//! - Never forwards inbound caller headers (`x-mcp-hub-*`, caller `Authorization`, etc.)
//! - Never follows HTTP redirects (`redirect::Policy::none()`)
//! - Enforces 15s connect/discovery timeout, 120s tool-call timeout, 135s total session deadline,
//!   max 20 pagination pages with cursor cycle detection, and 16 MiB response size cap.

use std::collections::HashSet;
use std::fmt;
use std::future::Future;
use std::path::Path;
use std::pin::Pin;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::Duration;

use futures_util::StreamExt;
use reqwest::header::{
    HeaderMap, HeaderValue, ACCEPT, ACCEPT_ENCODING, AUTHORIZATION, CONTENT_TYPE,
};
use serde_json::{json, Map, Value};
use tokio::sync::Mutex;
use url::Url;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::config::ConnectorConfig;
use crate::PKG_VERSION;

pub const INIT_TIMEOUT: Duration = Duration::from_secs(15);
pub const LIST_PAGE_TIMEOUT: Duration = Duration::from_secs(15);
pub const CALL_TOOL_TIMEOUT: Duration = Duration::from_secs(120);
pub const SESSION_TOTAL_TIMEOUT: Duration = Duration::from_secs(135);
pub const TERMINATE_TIMEOUT: Duration = Duration::from_secs(5);
pub const MAX_PAGINATION_PAGES: usize = 20;
pub const MAX_UPSTREAM_RESPONSE_BYTES: usize = 16 * 1024 * 1024;
pub const DEFAULT_MCP_PROTOCOL_VERSION: &str = "2025-03-26";

pub type BoxFuture<'a, T> = Pin<Box<dyn Future<Output = T> + Send + 'a>>;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UpstreamError {
    Config,
    Transport,
    Timeout,
    RedirectDenied,
    HttpStatus(u16),
    ResponseTooLarge,
    InvalidResponse,
    InvalidPagination,
    RpcError,
}

impl fmt::Display for UpstreamError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        // Generic non-secret descriptions only.
        match self {
            UpstreamError::Config => write!(f, "upstream client configuration invalid"),
            UpstreamError::Transport => write!(f, "upstream connection failed"),
            UpstreamError::Timeout => write!(f, "upstream operation timed out"),
            UpstreamError::RedirectDenied => write!(f, "upstream redirect denied"),
            UpstreamError::HttpStatus(code) => write!(f, "upstream returned HTTP {code}"),
            UpstreamError::ResponseTooLarge => write!(f, "upstream response exceeded size limit"),
            UpstreamError::InvalidResponse => write!(f, "upstream returned invalid MCP payload"),
            UpstreamError::InvalidPagination => write!(f, "upstream returned invalid pagination"),
            UpstreamError::RpcError => write!(f, "upstream returned JSON-RPC error"),
        }
    }
}

impl std::error::Error for UpstreamError {}

pub trait UpstreamMcpClient: Send + Sync {
    fn list_tools(&self) -> BoxFuture<'_, Result<Vec<Value>, UpstreamError>>;

    fn call_tool<'a>(
        &'a self,
        name: &'a str,
        arguments: Map<String, Value>,
    ) -> BoxFuture<'a, Result<Value, UpstreamError>>;
}

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
struct BearerSecret(String);

pub struct HttpUpstreamMcpClient {
    url: Url,
    bearer: BearerSecret,
    http: reqwest::Client,
}

impl fmt::Debug for HttpUpstreamMcpClient {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("HttpUpstreamMcpClient")
            .field("url", &self.url.as_str())
            .field("bearer", &"[REDACTED]")
            .finish()
    }
}

impl HttpUpstreamMcpClient {
    pub fn from_config(cfg: &ConnectorConfig) -> Result<Self, UpstreamError> {
        Self::new(
            cfg.upstream_url.clone(),
            &cfg.credentials.upstream_token,
            cfg.upstream_ca_path.as_deref(),
        )
    }

    pub fn new(
        url: Url,
        upstream_token: &str,
        ca_path: Option<&Path>,
    ) -> Result<Self, UpstreamError> {
        let mut builder = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy()
            .pool_idle_timeout(Duration::from_secs(30));

        if let Some(path) = ca_path {
            let pem = std::fs::read(path).map_err(|_| UpstreamError::Config)?;
            let cert =
                reqwest::Certificate::from_pem(&pem).map_err(|_| UpstreamError::Config)?;
            builder = builder.add_root_certificate(cert);
        }

        let http = builder.build().map_err(|_| UpstreamError::Config)?;
        Ok(Self {
            url,
            bearer: BearerSecret(upstream_token.to_string()),
            http,
        })
    }

    fn new_session(&self) -> UpstreamSession<'_> {
        UpstreamSession {
            client: self,
            state: Arc::new(Mutex::new(SessionMeta::default())),
            next_id: AtomicU64::new(1),
        }
    }
}

#[derive(Default, Clone)]
struct SessionMeta {
    session_id: Option<String>,
    protocol_version: Option<String>,
}

struct UpstreamSession<'a> {
    client: &'a HttpUpstreamMcpClient,
    state: Arc<Mutex<SessionMeta>>,
    next_id: AtomicU64,
}

impl<'a> UpstreamSession<'a> {
    fn next_rpc_id(&self) -> u64 {
        self.next_id.fetch_add(1, Ordering::Relaxed)
    }

    async fn build_headers(&self, include_content_type: bool) -> Result<HeaderMap, UpstreamError> {
        let mut headers = HeaderMap::new();
        let auth_val = HeaderValue::from_str(&format!("Bearer {}", self.client.bearer.0))
            .map_err(|_| UpstreamError::Config)?;
        headers.insert(AUTHORIZATION, auth_val);
        headers.insert(ACCEPT_ENCODING, HeaderValue::from_static("identity"));

        if include_content_type {
            headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
            headers.insert(
                ACCEPT,
                HeaderValue::from_static("application/json, text/event-stream"),
            );
        }

        let meta = self.state.lock().await.clone();
        if let Some(ref sid) = meta.session_id {
            let hv = HeaderValue::from_str(sid).map_err(|_| UpstreamError::InvalidResponse)?;
            headers.insert("mcp-session-id", hv);
        }
        if let Some(ref pv) = meta.protocol_version {
            let hv = HeaderValue::from_str(pv).map_err(|_| UpstreamError::InvalidResponse)?;
            headers.insert("mcp-protocol-version", hv);
        }
        Ok(headers)
    }

    async fn post_rpc(
        &self,
        payload: Value,
        expected_id: Option<u64>,
        timeout: Duration,
    ) -> Result<Value, UpstreamError> {
        let headers = self.build_headers(true).await?;
        let body = serde_json::to_vec(&payload).map_err(|_| UpstreamError::InvalidResponse)?;

        let send_fut = self
            .client
            .http
            .post(self.client.url.as_str())
            .headers(headers)
            .timeout(timeout)
            .body(body)
            .send();

        let resp = tokio::time::timeout(timeout, send_fut)
            .await
            .map_err(|_| UpstreamError::Timeout)?
            .map_err(|e| {
                if e.is_timeout() {
                    UpstreamError::Timeout
                } else {
                    UpstreamError::Transport
                }
            })?;

        let status = resp.status().as_u16();
        if (300..400).contains(&status) {
            return Err(UpstreamError::RedirectDenied);
        }

        if let Some(sid) = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            self.state.lock().await.session_id = Some(sid.to_string());
        }

        if status >= 400 {
            return Err(UpstreamError::HttpStatus(status));
        }

        let Some(req_id) = expected_id else {
            return Ok(Value::Null);
        };

        let content_type = resp
            .headers()
            .get(CONTENT_TYPE)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_ascii_lowercase();

        let mut stream = resp.bytes_stream();
        let mut buf = Vec::new();
        while let Some(chunk_res) = tokio::time::timeout(timeout, stream.next())
            .await
            .map_err(|_| UpstreamError::Timeout)?
        {
            let chunk = chunk_res.map_err(|e| {
                if e.is_timeout() {
                    UpstreamError::Timeout
                } else {
                    UpstreamError::Transport
                }
            })?;
            if buf.len().saturating_add(chunk.len()) > MAX_UPSTREAM_RESPONSE_BYTES {
                return Err(UpstreamError::ResponseTooLarge);
            }
            buf.extend_from_slice(&chunk);
        }

        let text = std::str::from_utf8(&buf).map_err(|_| UpstreamError::InvalidResponse)?;
        let rpc_msg = if content_type.contains("text/event-stream") {
            parse_sse_rpc_response(text, req_id).ok_or(UpstreamError::InvalidResponse)?
        } else {
            parse_json_rpc_response(text, req_id).ok_or(UpstreamError::InvalidResponse)?
        };

        if rpc_msg.get("error").is_some() {
            return Err(UpstreamError::RpcError);
        }
        rpc_msg
            .get("result")
            .cloned()
            .ok_or(UpstreamError::InvalidResponse)
    }

    async fn initialize(&self) -> Result<(), UpstreamError> {
        let id = self.next_rpc_id();
        let init_req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "initialize",
            "params": {
                "protocolVersion": DEFAULT_MCP_PROTOCOL_VERSION,
                "capabilities": {},
                "clientInfo": {
                    "name": "google-workspace-connector",
                    "version": PKG_VERSION,
                }
            }
        });
        let init_res = self.post_rpc(init_req, Some(id), INIT_TIMEOUT).await?;
        let negotiated = init_res
            .get("protocolVersion")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_MCP_PROTOCOL_VERSION)
            .to_string();
        self.state.lock().await.protocol_version = Some(negotiated);

        let initialized_notif = json!({
            "jsonrpc": "2.0",
            "method": "notifications/initialized",
        });
        let _ = self.post_rpc(initialized_notif, None, INIT_TIMEOUT).await?;
        Ok(())
    }

    async fn run_list_tools(&self) -> Result<Vec<Value>, UpstreamError> {
        let mut all_tools = Vec::new();
        let mut cursor: Option<String> = None;
        let mut seen: HashSet<String> = HashSet::new();

        loop {
            let id = self.next_rpc_id();
            let params = match cursor {
                Some(ref c) => json!({ "cursor": c }),
                None => json!({}),
            };
            let req = json!({
                "jsonrpc": "2.0",
                "id": id,
                "method": "tools/list",
                "params": params,
            });
            let res = self.post_rpc(req, Some(id), LIST_PAGE_TIMEOUT).await?;
            let page_tools = res
                .get("tools")
                .and_then(Value::as_array)
                .ok_or(UpstreamError::InvalidResponse)?;
            all_tools.extend(page_tools.iter().cloned());

            let next_cursor = res
                .get("nextCursor")
                .and_then(Value::as_str)
                .filter(|s| !s.is_empty())
                .map(ToOwned::to_owned);

            match next_cursor {
                None => break,
                Some(next) => {
                    if seen.contains(&next) || seen.len() >= MAX_PAGINATION_PAGES {
                        return Err(UpstreamError::InvalidPagination);
                    }
                    seen.insert(next.clone());
                    cursor = Some(next);
                }
            }
        }

        Ok(all_tools)
    }

    async fn run_call_tool(
        &self,
        name: &str,
        arguments: Map<String, Value>,
    ) -> Result<Value, UpstreamError> {
        let id = self.next_rpc_id();
        let req = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": "tools/call",
            "params": {
                "name": name,
                "arguments": arguments,
            }
        });
        self.post_rpc(req, Some(id), CALL_TOOL_TIMEOUT).await
    }

    async fn terminate(&self) {
        let has_sid = self.state.lock().await.session_id.is_some();
        if !has_sid {
            return;
        }
        let Ok(headers) = self.build_headers(false).await else {
            return;
        };
        let _ = tokio::time::timeout(
            TERMINATE_TIMEOUT,
            self.client
                .http
                .delete(self.client.url.as_str())
                .headers(headers)
                .timeout(TERMINATE_TIMEOUT)
                .send(),
        )
        .await;
    }
}

fn id_matches(msg: &Value, expected_id: u64) -> bool {
    msg.get("id").and_then(Value::as_u64) == Some(expected_id)
}

fn parse_json_rpc_response(text: &str, expected_id: u64) -> Option<Value> {
    let val: Value = serde_json::from_str(text).ok()?;
    if let Some(arr) = val.as_array() {
        arr.iter().find(|m| id_matches(m, expected_id)).cloned()
    } else if id_matches(&val, expected_id) {
        Some(val)
    } else {
        None
    }
}

fn parse_sse_rpc_response(raw: &str, expected_id: u64) -> Option<Value> {
    let mut data_lines: Vec<&str> = Vec::new();
    let mut matched: Option<Value> = None;

    for line in raw.lines().chain(std::iter::once("")) {
        let line = line.trim_end_matches('\r');
        if line.is_empty() {
            if !data_lines.is_empty() {
                let joined = data_lines.join("\n");
                data_lines.clear();
                if let Some(v) = parse_json_rpc_response(&joined, expected_id) {
                    matched = Some(v);
                }
            }
            continue;
        }
        if let Some(rest) = line.strip_prefix("data:") {
            data_lines.push(rest.strip_prefix(' ').unwrap_or(rest));
        }
    }
    matched
}

impl UpstreamMcpClient for HttpUpstreamMcpClient {
    fn list_tools(&self) -> BoxFuture<'_, Result<Vec<Value>, UpstreamError>> {
        Box::pin(async move {
            let session = self.new_session();
            let outcome = tokio::time::timeout(SESSION_TOTAL_TIMEOUT, async {
                session.initialize().await?;
                session.run_list_tools().await
            })
            .await;
            session.terminate().await;
            match outcome {
                Ok(res) => res,
                Err(_) => Err(UpstreamError::Timeout),
            }
        })
    }

    fn call_tool<'a>(
        &'a self,
        name: &'a str,
        arguments: Map<String, Value>,
    ) -> BoxFuture<'a, Result<Value, UpstreamError>> {
        Box::pin(async move {
            let session = self.new_session();
            let outcome = tokio::time::timeout(SESSION_TOTAL_TIMEOUT, async {
                session.initialize().await?;
                session.run_call_tool(name, arguments).await
            })
            .await;
            session.terminate().await;
            match outcome {
                Ok(res) => res,
                Err(_) => Err(UpstreamError::Timeout),
            }
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_json_and_sse_rpc_responses_accurately() {
        let json_raw = r#"{"jsonrpc":"2.0","id":2,"result":{"tools":[]}}"#;
        let parsed = parse_json_rpc_response(json_raw, 2).unwrap();
        assert!(parsed.get("result").is_some());
        assert!(parse_json_rpc_response(json_raw, 99).is_none());

        let sse_raw = ": keepalive\n\nevent: message\nid: evt-1\ndata: {\"jsonrpc\":\"2.0\",\"id\":3,\"result\":{\"ok\":true}}\n\n";
        let sse_parsed = parse_sse_rpc_response(sse_raw, 3).unwrap();
        assert_eq!(sse_parsed["result"]["ok"], json!(true));
    }
}

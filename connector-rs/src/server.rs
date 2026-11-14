//! Stateless Streamable HTTP MCP server (`/mcp` + `/health`) matching `src/connector/server.ts`.
//!
//! Enforces:
//! - Hub pairing bearer + HMAC `v3`/`v4` delegation verification on every `/mcp` request
//! - Sessionless contract (`Mcp-Session-Id` header rejected with `400`)
//! - `POST`-only `/mcp` (`405` with `Allow: POST` for non-`POST`)
//! - Bounded active concurrency semaphore (`max_active = 8`, `503 Connector busy` on overflow)
//! - `2 MiB` (`2,097,152` bytes) request body limit
//! - Closed catalog policy + server-side `account` pinning + secret-leak response guard
//! - Metadata-only stdout audit events (`{ caller, tool, outcome }`).

use std::sync::Arc;
use std::time::Duration;

use axum::body::{to_bytes, Body};
use axum::extract::{Request, State};
use axum::http::header::{ALLOW, CACHE_CONTROL, CONTENT_LENGTH, CONTENT_TYPE};
use axum::http::{HeaderValue, Method, StatusCode};
use axum::response::{IntoResponse, Response};
use axum::routing::{any, get};
use axum::Router;
use futures_util::future::join_all;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use tokio::sync::Semaphore;

use crate::config::ConnectorConfig;
use crate::policy;
use crate::redact;
use crate::security::Verifier;
use crate::upstream::{HttpUpstreamMcpClient, UpstreamMcpClient};
use crate::{PKG_VERSION, VERSION};

pub const MAX_ACTIVE_REQUESTS: usize = 8;
pub const MAX_BODY_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_BATCH_MESSAGES: usize = 64;
pub const REQUEST_TIMEOUT: Duration = Duration::from_secs(150);

pub const SUPPORTED_PROTOCOL_VERSIONS: &[&str] = &[
    "2025-11-25",
    "2025-06-18",
    "2025-03-26",
    "2024-11-05",
    "2024-10-07",
];
pub const DEFAULT_NEGOTIATED_PROTOCOL_VERSION: &str = "2025-03-26";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AuditEvent {
    pub caller: String,
    pub tool: String,
    pub outcome: String,
}

pub type AuditSink = Arc<dyn Fn(AuditEvent) + Send + Sync>;

pub fn stdout_audit_sink() -> AuditSink {
    Arc::new(|event: AuditEvent| {
        if let Ok(line) = serde_json::to_string(&event) {
            println!("{line}");
        }
    })
}

pub struct ConnectorState {
    pub config: ConnectorConfig,
    pub verifier: Verifier,
    pub semaphore: Arc<Semaphore>,
    pub upstream: Arc<dyn UpstreamMcpClient>,
    pub audit: AuditSink,
}

impl ConnectorState {
    pub fn new(config: ConnectorConfig) -> Result<Arc<Self>, String> {
        let upstream = HttpUpstreamMcpClient::from_config(&config)
            .map_err(|e| e.to_string())?;
        Ok(Self::with_components(
            config,
            Arc::new(upstream),
            stdout_audit_sink(),
        ))
    }

    pub fn with_components(
        config: ConnectorConfig,
        upstream: Arc<dyn UpstreamMcpClient>,
        audit: AuditSink,
    ) -> Arc<Self> {
        let verifier = Verifier::new(
            &config.credentials.pairing_token,
            &config.credentials.delegation_secret,
            &config.audience,
        );
        Arc::new(Self {
            config,
            verifier,
            semaphore: Arc::new(Semaphore::new(MAX_ACTIVE_REQUESTS)),
            upstream,
            audit,
        })
    }

    pub fn emit_audit(&self, caller: &str, tool: &str, outcome: &str) {
        (self.audit)(AuditEvent {
            caller: caller.to_string(),
            tool: tool.to_string(),
            outcome: outcome.to_string(),
        });
    }
}

pub fn build_router(state: Arc<ConnectorState>) -> Router {
    Router::new()
        .route("/health", get(handle_health))
        .route("/healthz", get(handle_health))
        .route("/mcp", any(handle_mcp))
        .with_state(state)
}

fn json_status(status: StatusCode, body: Value) -> Response {
    (
        status,
        [
            (CONTENT_TYPE, HeaderValue::from_static("application/json")),
            (CACHE_CONTROL, HeaderValue::from_static("no-store")),
        ],
        body.to_string(),
    )
        .into_response()
}

fn method_not_allowed_post() -> Response {
    let mut resp = Response::new(Body::empty());
    *resp.status_mut() = StatusCode::METHOD_NOT_ALLOWED;
    resp.headers_mut()
        .insert(ALLOW, HeaderValue::from_static("POST"));
    resp.headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    resp
}

async fn handle_health() -> Response {
    json_status(
        StatusCode::OK,
        json!({
            "status": "ok",
            "app": "google-workspace",
            "version": VERSION,
        }),
    )
}

async fn handle_mcp(State(state): State<Arc<ConnectorState>>, req: Request) -> Response {
    let (parts, body) = req.into_parts();

    // 1. Verify Bearer pairing token + Hub v3/v4 delegation signature + bounded nonce replay.
    let Ok(identity) = state.verifier.verify(&parts.headers) else {
        return json_status(StatusCode::UNAUTHORIZED, json!({ "error": "Unauthorized" }));
    };

    // 2. Stateless Streamable HTTP: reject any caller-supplied MCP session ID.
    if parts.headers.contains_key("mcp-session-id") {
        return json_status(
            StatusCode::BAD_REQUEST,
            json!({ "error": "Sessions are not accepted" }),
        );
    }

    // 3. Stateless JSON responses accept POST only.
    if parts.method != Method::POST {
        return method_not_allowed_post();
    }

    // 4. Bounded max_active = 8 concurrency guard (no unbounded connector queue).
    let Ok(_permit) = state.semaphore.clone().try_acquire_owned() else {
        return json_status(
            StatusCode::SERVICE_UNAVAILABLE,
            json!({ "error": "Connector busy" }),
        );
    };

    // 5. Enforce 2 MiB request body limit (fast Content-Length check + bounded stream read).
    if let Some(cl_raw) = parts
        .headers
        .get(CONTENT_LENGTH)
        .and_then(|v| v.to_str().ok())
    {
        if let Ok(cl) = cl_raw.trim().parse::<usize>() {
            if cl > MAX_BODY_BYTES {
                return json_status(
                    StatusCode::PAYLOAD_TOO_LARGE,
                    json!({ "error": "Request body too large" }),
                );
            }
        }
    }

    let Ok(body_bytes) = to_bytes(body, MAX_BODY_BYTES).await else {
        return json_status(
            StatusCode::PAYLOAD_TOO_LARGE,
            json!({ "error": "Request body too large" }),
        );
    };

    // 6. Optional MCP-Protocol-Version header validation.
    if let Some(pv_hdr) = parts.headers.get("mcp-protocol-version") {
        let Ok(pv_str) = pv_hdr.to_str() else {
            return json_status(StatusCode::BAD_REQUEST, json!({ "error": "Invalid request" }));
        };
        let pv = pv_str.trim();
        if !pv.is_empty() && !SUPPORTED_PROTOCOL_VERSIONS.contains(&pv) {
            return json_status(
                StatusCode::BAD_REQUEST,
                json!({
                    "jsonrpc": "2.0",
                    "error": {
                        "code": -32000,
                        "message": "Bad Request: Unsupported protocol version",
                    },
                    "id": null,
                }),
            );
        }
    }

    // 7. Parse JSON body.
    let Ok(parsed_json) = serde_json::from_slice::<Value>(&body_bytes) else {
        return json_status(StatusCode::BAD_REQUEST, json!({ "error": "Invalid request" }));
    };

    match tokio::time::timeout(
        REQUEST_TIMEOUT,
        dispatch_jsonrpc_payload(&state, &identity.client, &identity.scopes, parsed_json),
    )
    .await
    {
        Ok(resp) => resp,
        Err(_) => json_status(
            StatusCode::INTERNAL_SERVER_ERROR,
            json!({ "error": "Connector request failed" }),
        ),
    }
}

fn is_valid_jsonrpc_object(v: &Value) -> bool {
    let Some(obj) = v.as_object() else {
        return false;
    };
    if obj.get("jsonrpc").and_then(Value::as_str) != Some("2.0") {
        return false;
    }
    let has_method = obj.get("method").and_then(Value::as_str).is_some();
    let has_result_or_err = obj.contains_key("result") || obj.contains_key("error");
    if !has_method && !has_result_or_err {
        return false;
    }
    if let Some(id_val) = obj.get("id") {
        if !(id_val.is_string() || id_val.is_i64() || id_val.is_u64() || id_val.is_null()) {
            return false;
        }
    }
    true
}

fn is_jsonrpc_request(obj: &Map<String, Value>) -> bool {
    obj.get("method").and_then(Value::as_str).is_some()
        && obj.get("id").is_some_and(|id| !id.is_null())
}

fn invalid_jsonrpc_response(code: i64, message: &str) -> Response {
    json_status(
        StatusCode::BAD_REQUEST,
        json!({
            "jsonrpc": "2.0",
            "error": {
                "code": code,
                "message": message,
            },
            "id": null,
        }),
    )
}

async fn dispatch_jsonrpc_payload(
    state: &Arc<ConnectorState>,
    caller: &str,
    scopes: &[String],
    payload: Value,
) -> Response {
    let (is_batch, messages) = match payload {
        Value::Array(items) => {
            if items.is_empty() || items.len() > MAX_BATCH_MESSAGES {
                return invalid_jsonrpc_response(-32600, "Invalid Request");
            }
            if !items.iter().all(is_valid_jsonrpc_object) {
                return invalid_jsonrpc_response(-32700, "Parse error: Invalid JSON-RPC message");
            }
            (true, items)
        }
         single => {
            if !is_valid_jsonrpc_object(&single) {
                return invalid_jsonrpc_response(-32700, "Parse error: Invalid JSON-RPC message");
            }
            (false, vec![single])
        }
    };

    let requests: Vec<&Map<String, Value>> = messages
        .iter()
        .filter_map(Value::as_object)
        .filter(|obj| is_jsonrpc_request(obj))
        .collect();

    if requests.is_empty() {
        // Notifications or client responses only (e.g. notifications/initialized) -> 202 Accepted.
        return (StatusCode::ACCEPTED, Body::empty()).into_response();
    }

    let futures = requests
        .into_iter()
        .map(|req_obj| handle_single_rpc_request(state, caller, scopes, req_obj));
    let mut responses: Vec<Value> = join_all(futures).await;

    if is_batch {
        json_status(StatusCode::OK, Value::Array(responses))
    } else {
        json_status(
            StatusCode::OK,
            responses.pop().unwrap_or(Value::Null),
        )
    }
}

fn rpc_ok_val(id: Value, result: Value) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "result": result,
    })
}

fn rpc_err_val(id: Value, code: i64, message: &str) -> Value {
    json!({
        "jsonrpc": "2.0",
        "id": id,
        "error": {
            "code": code,
            "message": message,
        }
    })
}

async fn handle_single_rpc_request(
    state: &Arc<ConnectorState>,
    caller: &str,
    scopes: &[String],
    req_obj: &Map<String, Value>,
) -> Value {
    let id = req_obj.get("id").cloned().unwrap_or(Value::Null);
    let method = req_obj
        .get("method")
        .and_then(Value::as_str)
        .unwrap_or("");
    let params = req_obj.get("params").and_then(Value::as_object);

    match method {
        "initialize" => {
            let requested_proto = params
                .and_then(|p| p.get("protocolVersion"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let negotiated = if SUPPORTED_PROTOCOL_VERSIONS.contains(&requested_proto) {
                requested_proto
            } else {
                DEFAULT_NEGOTIATED_PROTOCOL_VERSION
            };
            rpc_ok_val(
                id,
                json!({
                    "protocolVersion": negotiated,
                    "capabilities": {
                        "tools": {}
                    },
                    "serverInfo": {
                        "name": "google-workspace",
                        "version": PKG_VERSION,
                    }
                }),
            )
        }
        "ping" => rpc_ok_val(id, json!({})),
        "tools/list" => match state.upstream.list_tools().await {
            Ok(upstream_tools) => {
                let mut filtered = Vec::new();
                for tool in &upstream_tools {
                    let Some(name) = tool.get("name").and_then(Value::as_str) else {
                        continue;
                    };
                    if policy::authorized(name, scopes, None) {
                        if let Some(sanitized) = policy::sanitize_tool_definition(tool) {
                            filtered.push(sanitized);
                        }
                    }
                }
                state.emit_audit(caller, "tools/list", "ok");
                rpc_ok_val(id, json!({ "tools": filtered }))
            }
            Err(_) => {
                state.emit_audit(caller, "tools/list", "failed");
                rpc_err_val(id, -32603, "Upstream discovery failed")
            }
        },
        "tools/call" => {
            let name = params
                .and_then(|p| p.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let args_opt: Option<Map<String, Value>> = match params.and_then(|p| p.get("arguments")) {
                None | Some(Value::Null) => Some(Map::new()),
                Some(Value::Object(m)) => Some(m.clone()),
                Some(_) => None,
            };

            let Some(mut pinned_args) = args_opt.filter(|m| {
                !name.is_empty() && policy::authorized(name, scopes, Some(m))
            }) else {
                state.emit_audit(caller, "tools/call", "denied");
                return rpc_ok_val(
                    id,
                    json!({
                        "isError": true,
                        "content": [{
                            "type": "text",
                            "text": "Unknown or unauthorized MCP tool",
                        }]
                    }),
                );
            };

            pinned_args.insert(
                "account".to_string(),
                Value::String(state.config.account.clone()),
            );

            match state.upstream.call_tool(name, pinned_args).await {
                Ok(result) => {
                    let upstream_rejected = result
                        .get("isError")
                        .and_then(Value::as_bool)
                        .unwrap_or(false);
                    let serialized = serde_json::to_string(&result).unwrap_or_default();
                    let leaked_secret = redact::contains_secret_material(
                        &serialized,
                        &state.config.secret_values(),
                    );
                    if upstream_rejected || leaked_secret {
                        state.emit_audit(caller, name, "failed");
                        rpc_ok_val(
                            id,
                            json!({
                                "isError": true,
                                "content": [{
                                    "type": "text",
                                    "text": "Google MCP operation failed",
                                }]
                            }),
                        )
                    } else {
                        state.emit_audit(caller, name, "ok");
                        rpc_ok_val(id, result)
                    }
                }
                Err(_) => {
                    state.emit_audit(caller, name, "failed");
                    rpc_ok_val(
                        id,
                        json!({
                            "isError": true,
                            "content": [{
                                "type": "text",
                                "text": "Google MCP operation failed",
                            }]
                        }),
                    )
                }
            }
        }
        _ => rpc_err_val(id, -32601, "Method not found"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::extract::State as AxumState;
    use axum::http::{HeaderMap, HeaderValue, Request as HttpRequest};
    use axum::routing::post;
    use rand::RngCore;
    use std::collections::BTreeSet;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Mutex;
    use std::time::{SystemTime, UNIX_EPOCH};
    use tokio::net::TcpListener;
    use tower::ServiceExt;

    use crate::security::hmac_sha256_hex;

    const TOKEN: &str = "pairing-secret-for-synthetic-tests-only";
    const SECRET: &str = "delegation-secret-for-synthetic-tests-only";
    const UPSTREAM_TOKEN: &str = "upstream-secret-for-synthetic-tests-only";

    fn now_secs() -> i64 {
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs() as i64
    }

    fn signed_headers(granted: &str, caller: &str) -> Vec<(&'static str, String)> {
        let ts = now_secs();
        let mut nonce_bytes = [0u8; 20];
        rand::thread_rng().fill_bytes(&mut nonce_bytes);
        let nonce = hex::encode(nonce_bytes);
        let sorted: Vec<String> = granted
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .collect::<BTreeSet<String>>()
            .into_iter()
            .collect();
        let canonical = format!(
            "v3\ngoogle-workspace\n{caller}\n{ts}\n{nonce}\n{}",
            sorted.join(",")
        );
        let sig = hmac_sha256_hex(SECRET, &canonical);
        vec![
            ("authorization", format!("Bearer {TOKEN}")),
            ("x-mcp-hub-client-id", caller.to_string()),
            ("x-mcp-hub-client-scopes", granted.to_string()),
            ("x-mcp-hub-client-timestamp", ts.to_string()),
            ("x-mcp-hub-client-nonce", nonce),
            ("x-mcp-hub-client-signature", sig),
        ]
    }

    #[tokio::test]
    async fn full_proxy_scoped_discovery_denial_pinning_concurrency_and_redaction() {
        crate::ensure_crypto_provider();

        #[derive(Default)]
        struct FakeUpstreamState {
            tool_calls: AtomicUsize,
            deleted_sessions: AtomicUsize,
        }

        let up_state = Arc::new(FakeUpstreamState::default());
        let up_state_route = up_state.clone();

        let upstream_router = Router::new()
            .route(
                "/mcp",
                post(
                    move |AxumState(st): AxumState<Arc<FakeUpstreamState>>,
                          headers: HeaderMap,
                          body: String| async move {
                        assert_eq!(
                            headers.get("authorization").and_then(|v| v.to_str().ok()),
                            Some(&format!("Bearer {UPSTREAM_TOKEN}")[..])
                        );
                        // Connector must NEVER forward Hub delegation headers upstream.
                        assert!(headers.get("x-mcp-hub-client-id").is_none());
                        assert!(headers.get("x-mcp-hub-client-signature").is_none());

                        let msg: Value = serde_json::from_str(&body).unwrap();
                        let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
                        let id = msg.get("id").cloned().unwrap_or(Value::Null);

                        match method {
                            "initialize" => {
                                let mut r = json_status(
                                    StatusCode::OK,
                                    json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": {
                                            "protocolVersion": "2025-03-26",
                                            "capabilities": { "tools": {} },
                                            "serverInfo": { "name": "fake-google", "version": "1" }
                                        }
                                    }),
                                );
                                r.headers_mut().insert(
                                    "mcp-session-id",
                                    HeaderValue::from_static("fake-session-123"),
                                );
                                r
                            }
                            "notifications/initialized" => {
                                assert_eq!(
                                    headers.get("mcp-session-id").and_then(|v| v.to_str().ok()),
                                    Some("fake-session-123")
                                );
                                (StatusCode::ACCEPTED, Body::empty()).into_response()
                            }
                            "tools/list" => json_status(
                                StatusCode::OK,
                                json!({
                                    "jsonrpc": "2.0",
                                    "id": id,
                                    "result": {
                                        "tools": [
                                            {
                                                "name": "search",
                                                "inputSchema": {
                                                    "type": "object",
                                                    "properties": { "account": { "type": "string" }, "query": { "type": "string" } }
                                                }
                                            },
                                            {
                                                "name": "createGmailDraft",
                                                "inputSchema": {
                                                    "type": "object",
                                                    "properties": { "account": { "type": "string" } }
                                                }
                                            },
                                            {
                                                "name": "manage_accounts",
                                                "inputSchema": { "type": "object", "properties": {} }
                                            },
                                            {
                                                "name": "futureTool",
                                                "inputSchema": { "type": "object", "properties": {} }
                                            }
                                        ]
                                    }
                                }),
                            ),
                            "tools/call" => {
                                st.tool_calls.fetch_add(1, Ordering::SeqCst);
                                let params = msg["params"].as_object().unwrap();
                                let name = params["name"].as_str().unwrap();
                                let args = params["arguments"].as_object().unwrap();
                                assert_eq!(args.get("account").and_then(Value::as_str), Some("pinned"));

                                let query = args.get("query").and_then(Value::as_str).unwrap_or(name);
                                if query == "error" {
                                    return json_status(
                                        StatusCode::OK,
                                        json!({
                                            "jsonrpc": "2.0",
                                            "id": id,
                                            "error": {
                                                "code": -32603,
                                                "message": format!("{SECRET} {UPSTREAM_TOKEN}")
                                            }
                                        }),
                                    );
                                }
                                if query == "secret" {
                                    return json_status(
                                        StatusCode::OK,
                                        json!({
                                            "jsonrpc": "2.0",
                                            "id": id,
                                            "result": {
                                                "content": [{
                                                    "type": "text",
                                                    "text": "refresh_token: should-never-escape"
                                                }]
                                            }
                                        }),
                                    );
                                }
                                let delay_ms = if query == "slow" { 50 } else { 1 };
                                tokio::time::sleep(Duration::from_millis(delay_ms)).await;
                                json_status(
                                    StatusCode::OK,
                                    json!({
                                        "jsonrpc": "2.0",
                                        "id": id,
                                        "result": {
                                            "content": [{ "type": "text", "text": query }]
                                        }
                                    }),
                                )
                            }
                            _ => json_status(StatusCode::BAD_REQUEST, json!({})),
                        }
                    },
                )
                .delete(
                    |AxumState(st): AxumState<Arc<FakeUpstreamState>>, headers: HeaderMap| async move {
                        if headers.get("mcp-session-id").is_some() {
                            st.deleted_sessions.fetch_add(1, Ordering::SeqCst);
                        }
                        StatusCode::OK
                    },
                ),
            )
            .with_state(up_state_route);

        let up_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let up_port = up_listener.local_addr().unwrap().port();
        let up_task = tokio::spawn(async move {
            let _ = axum::serve(up_listener, upstream_router).await;
        });

        let audits: Arc<Mutex<Vec<AuditEvent>>> = Arc::new(Mutex::new(Vec::new()));
        let audits_sink = audits.clone();
        let cfg = ConnectorConfig::new_direct(
            TOKEN,
            SECRET,
            UPSTREAM_TOKEN,
            "google-workspace",
            &format!("http://127.0.0.1:{up_port}/mcp"),
            "pinned",
        )
        .unwrap();
        let up_client = Arc::new(HttpUpstreamMcpClient::from_config(&cfg).unwrap());
        let state = ConnectorState::with_components(
            cfg,
            up_client,
            Arc::new(move |ev| audits_sink.lock().unwrap().push(ev)),
        );
        let app = build_router(state);

        let post_mcp = |app_clone: Router, granted: &'static str, caller: &'static str, rpc: Value| async move {
            let mut req_builder = HttpRequest::builder()
                .method("POST")
                .uri("/mcp")
                .header("content-type", "application/json");
            for (k, v) in signed_headers(granted, caller) {
                req_builder = req_builder.header(k, v);
            }
            let resp = app_clone
                .oneshot(req_builder.body(Body::from(rpc.to_string())).unwrap())
                .await
                .unwrap();
            let status = resp.status();
            let bytes = to_bytes(resp.into_body(), 1024 * 1024).await.unwrap();
            let val: Value = serde_json::from_slice(&bytes).unwrap_or(Value::Null);
            (status, val)
        };

        // Scoped discovery
        let (st_alice_list, alice_list) = post_mcp(
            app.clone(),
            "workspace:read",
            "alice",
            json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}),
        )
        .await;
        assert_eq!(st_alice_list, StatusCode::OK);
        let alice_tools = alice_list["result"]["tools"].as_array().unwrap();
        assert_eq!(alice_tools.len(), 1);
        assert_eq!(alice_tools[0]["name"], "search");
        assert!(alice_tools[0]["inputSchema"]["properties"]
            .get("account")
            .is_none());

        let (_, bob_list) = post_mcp(
            app.clone(),
            "gmail:draft:create",
            "bob",
            json!({"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}),
        )
        .await;
        let bob_tools = bob_list["result"]["tools"].as_array().unwrap();
        assert_eq!(bob_tools.len(), 1);
        assert_eq!(bob_tools[0]["name"], "createGmailDraft");

        // Direct denial before upstream
        let (_, denied) = post_mcp(
            app.clone(),
            "workspace:read",
            "alice",
            json!({"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"createGmailDraft","arguments":{}}}),
        )
        .await;
        assert_eq!(denied["result"]["isError"], json!(true));
        assert_eq!(up_state.tool_calls.load(Ordering::SeqCst), 0);

        // Concurrent correlation
        let (r1, r2, r3) = tokio::join!(
            post_mcp(
                app.clone(),
                "workspace:read",
                "alice",
                json!({"jsonrpc":"2.0","id":10,"method":"tools/call","params":{"name":"search","arguments":{"query":"slow"}}}),
            ),
            post_mcp(
                app.clone(),
                "gmail:draft:create",
                "bob",
                json!({"jsonrpc":"2.0","id":11,"method":"tools/call","params":{"name":"createGmailDraft","arguments":{}}}),
            ),
            post_mcp(
                app.clone(),
                "workspace:read",
                "alice",
                json!({"jsonrpc":"2.0","id":12,"method":"tools/call","params":{"name":"search","arguments":{"query":"fast"}}}),
            ),
        );
        assert_eq!(r1.1["result"]["content"][0]["text"], "slow");
        assert_eq!(r2.1["result"]["content"][0]["text"], "createGmailDraft");
        assert_eq!(r3.1["result"]["content"][0]["text"], "fast");

        // Upstream error & secret-in-response redaction
        let (_, failure) = post_mcp(
            app.clone(),
            "workspace:read",
            "alice",
            json!({"jsonrpc":"2.0","id":13,"method":"tools/call","params":{"name":"search","arguments":{"query":"error"}}}),
        )
        .await;
        assert_eq!(failure["result"]["isError"], json!(true));

        let (_, leaked) = post_mcp(
            app.clone(),
            "workspace:read",
            "alice",
            json!({"jsonrpc":"2.0","id":14,"method":"tools/call","params":{"name":"search","arguments":{"query":"secret"}}}),
        )
        .await;
        assert_eq!(leaked["result"]["isError"], json!(true));
        assert!(!leaked.to_string().contains("should-never-escape"));

        // Session rejection (400), GET 405 + replay 401, health 200
        let mut sess_req = HttpRequest::builder()
            .method("POST")
            .uri("/mcp")
            .header("mcp-session-id", "other-caller-session")
            .header("content-type", "application/json");
        for (k, v) in signed_headers("workspace:read", "alice") {
            sess_req = sess_req.header(k, v);
        }
        let sess_resp = app
            .clone()
            .oneshot(sess_req.body(Body::from("{}")).unwrap())
            .await
            .unwrap();
        assert_eq!(sess_resp.status(), StatusCode::BAD_REQUEST);

        let replay_hdrs = signed_headers("workspace:read", "alice");
        let mut get1 = HttpRequest::builder().method("GET").uri("/mcp");
        let mut get2 = HttpRequest::builder().method("GET").uri("/mcp");
        for (k, v) in &replay_hdrs {
            get1 = get1.header(*k, v.as_str());
            get2 = get2.header(*k, v.as_str());
        }
        let get1_resp = app.clone().oneshot(get1.body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(get1_resp.status(), StatusCode::METHOD_NOT_ALLOWED);
        assert_eq!(get1_resp.headers().get(ALLOW).unwrap(), "POST");

        let get2_resp = app.clone().oneshot(get2.body(Body::empty()).unwrap()).await.unwrap();
        assert_eq!(get2_resp.status(), StatusCode::UNAUTHORIZED);

        let health_resp = app
            .clone()
            .oneshot(HttpRequest::builder().uri("/health").body(Body::empty()).unwrap())
            .await
            .unwrap();
        assert_eq!(health_resp.status(), StatusCode::OK);

        // Verify sessions were terminated cleanly and zero secrets leaked in audits/failures
        assert!(up_state.deleted_sessions.load(Ordering::SeqCst) >= 5);
        let audit_snapshot = serde_json::to_string(&*audits.lock().unwrap()).unwrap();
        let combined = format!("{audit_snapshot} {failure}");
        for forbidden in [
            TOKEN,
            SECRET,
            UPSTREAM_TOKEN,
            "slow",
            "fast",
            "signature",
            "should-never-escape",
        ] {
            assert!(!combined.contains(forbidden), "leaked forbidden text: {forbidden}");
        }
        assert!(audit_snapshot.contains("bob"));

        up_task.abort();
    }

    #[tokio::test]
    async fn enforces_max_active_8_concurrency_and_2mib_body_limit() {
        struct SlowMockUpstream {
            barrier: Arc<tokio::sync::Notify>,
        }
        impl UpstreamMcpClient for SlowMockUpstream {
            fn list_tools(
                &self,
            ) -> crate::upstream::BoxFuture<'_, Result<Vec<Value>, crate::upstream::UpstreamError>>
            {
                let b = self.barrier.clone();
                Box::pin(async move {
                    b.notified().await;
                    Ok(Vec::new())
                })
            }
            fn call_tool<'a>(
                &'a self,
                _name: &'a str,
                _arguments: Map<String, Value>,
            ) -> crate::upstream::BoxFuture<'a, Result<Value, crate::upstream::UpstreamError>>
            {
                Box::pin(async { Ok(json!({"content": []})) })
            }
        }

        let barrier = Arc::new(tokio::sync::Notify::new());
        let cfg = ConnectorConfig::new_direct(
            TOKEN,
            SECRET,
            UPSTREAM_TOKEN,
            "google-workspace",
            "http://127.0.0.1:3110/mcp",
            "pinned",
        )
        .unwrap();
        let state = ConnectorState::with_components(
            cfg,
            Arc::new(SlowMockUpstream {
                barrier: barrier.clone(),
            }),
            Arc::new(|_| {}),
        );
        let app = build_router(state.clone());

        // Oversized > 2 MiB body rejected with 413
        let big_body = format!(
            r#"{{"jsonrpc":"2.0","id":1,"method":"ping","pad":"{}"}}"#,
            "x".repeat(MAX_BODY_BYTES + 1024)
        );
        let mut big_req = HttpRequest::builder()
            .method("POST")
            .uri("/mcp")
            .header("content-type", "application/json");
        for (k, v) in signed_headers("workspace:read", "alice") {
            big_req = big_req.header(k, v);
        }
        let big_resp = app
            .clone()
            .oneshot(big_req.body(Body::from(big_body)).unwrap())
            .await
            .unwrap();
        assert_eq!(big_resp.status(), StatusCode::PAYLOAD_TOO_LARGE);

        // Spawn 8 in-flight requests holding all 8 semaphore permits
        let mut handles = Vec::new();
        for _ in 0..MAX_ACTIVE_REQUESTS {
            let app_c = app.clone();
            handles.push(tokio::spawn(async move {
                let mut r = HttpRequest::builder()
                    .method("POST")
                    .uri("/mcp")
                    .header("content-type", "application/json");
                for (k, v) in signed_headers("workspace:read", "alice") {
                    r = r.header(k, v);
                }
                app_c
                    .oneshot(
                        r.body(Body::from(
                            r#"{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}"#,
                        ))
                        .unwrap(),
                    )
                    .await
                    .unwrap()
                    .status()
            }));
        }

        // Wait until all 8 permits are acquired
        for _ in 0..50 {
            if state.semaphore.available_permits() == 0 {
                break;
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
        assert_eq!(state.semaphore.available_permits(), 0);

        // 9th concurrent request immediately receives 503 Connector busy
        let mut ninth = HttpRequest::builder()
            .method("POST")
            .uri("/mcp")
            .header("content-type", "application/json");
        for (k, v) in signed_headers("workspace:read", "alice") {
            ninth = ninth.header(k, v);
        }
        let ninth_resp = app
            .clone()
            .oneshot(
                ninth
                    .body(Body::from(r#"{"jsonrpc":"2.0","id":9,"method":"ping"}"#))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(ninth_resp.status(), StatusCode::SERVICE_UNAVAILABLE);

        // Release all 8 in-flight requests
        barrier.notify_waiters();
        for h in handles {
            assert_eq!(h.await.unwrap(), StatusCode::OK);
        }
        assert_eq!(state.semaphore.available_permits(), MAX_ACTIVE_REQUESTS);
    }
}

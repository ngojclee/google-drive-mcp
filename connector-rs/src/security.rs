//! Hub pairing bearer + HMAC-SHA256 `v3`/`v4` delegation verification with
//! bounded `10,000`-entry nonce replay protection (exact `src/connector/security.ts` parity).

use std::collections::{BTreeSet, HashMap};
use std::fmt;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use axum::http::HeaderMap;
use subtle::ConstantTimeEq;
use zeroize::{Zeroize, ZeroizeOnDrop};

use crate::policy;

pub const DEFAULT_REPLAY_CAPACITY: usize = 10_000;
pub const MAX_SKEW_SECS: i64 = 90;
pub const MAX_HEADER_LEN: usize = 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AuthError;

impl fmt::Display for AuthError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "unauthorized")
    }
}

impl std::error::Error for AuthError {}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DelegatedIdentity {
    pub client: String,
    pub app: Option<String>,
    pub scopes: Vec<String>,
}

/// Constant-time string equality via SHA-256 digest comparison
/// (matches `equal(a, b)` in `src/connector/security.ts`).
pub fn ct_equal(a: &str, b: &str) -> bool {
    use sha2::{Digest, Sha256};
    let da = Sha256::digest(a.as_bytes());
    let db = Sha256::digest(b.as_bytes());
    da.ct_eq(&db).into()
}

pub fn hmac_sha256_hex(secret: &str, payload: &str) -> String {
    use hmac::{Hmac, Mac};
    use sha2::Sha256;
    type HmacSha256 = Hmac<Sha256>;

    let mut mac = HmacSha256::new_from_slice(secret.as_bytes()).expect("HMAC accepts any key size");
    mac.update(payload.as_bytes());
    hex::encode(mac.finalize().into_bytes())
}

fn unix_now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn get_single_header<'a>(headers: &'a HeaderMap, name: &str) -> Result<&'a str, AuthError> {
    let mut iter = headers.get_all(name).iter();
    let val = iter.next().ok_or(AuthError)?;
    if iter.next().is_some() {
        // Reject duplicate headers just like Node IncomingHttpHeaders rejecting string[].
        return Err(AuthError);
    }
    let raw = val.to_str().map_err(|_| AuthError)?;
    if raw.len() > MAX_HEADER_LEN {
        return Err(AuthError);
    }
    Ok(raw.trim())
}

fn is_valid_client_id(s: &str) -> bool {
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 48 {
        return false;
    }
    b[0].is_ascii_alphanumeric()
        && b[1..]
            .iter()
            .all(|&c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
}

fn is_valid_app_id(s: &str) -> bool {
    let b = s.as_bytes();
    if b.is_empty() || b.len() > 64 {
        return false;
    }
    b[0].is_ascii_alphanumeric()
        && b[1..]
            .iter()
            .all(|&c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'.' | b'-'))
}

fn is_valid_nonce(s: &str) -> bool {
    let b = s.as_bytes();
    (20..=128).contains(&b.len())
        && b.iter()
            .all(|&c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-'))
}

fn is_valid_hex64(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

#[derive(Clone, Zeroize, ZeroizeOnDrop)]
struct VerifierSecrets {
    token: String,
    secret: String,
}

pub struct Verifier {
    secrets: VerifierSecrets,
    audience: String,
    capacity: usize,
    nonces: Mutex<HashMap<String, i64>>,
}

impl fmt::Debug for Verifier {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Verifier")
            .field("audience", &self.audience)
            .field("capacity", &self.capacity)
            .finish_non_exhaustive()
    }
}

impl Verifier {
    pub fn new(token: &str, secret: &str, audience: &str) -> Self {
        Self::with_capacity(token, secret, audience, DEFAULT_REPLAY_CAPACITY)
    }

    pub fn with_capacity(token: &str, secret: &str, audience: &str, capacity: usize) -> Self {
        Self {
            secrets: VerifierSecrets {
                token: token.to_string(),
                secret: secret.to_string(),
            },
            audience: audience.to_string(),
            capacity,
            nonces: Mutex::new(HashMap::new()),
        }
    }

    pub fn verify(&self, headers: &HeaderMap) -> Result<DelegatedIdentity, AuthError> {
        self.verify_at(headers, unix_now())
    }

    pub fn verify_at(&self, headers: &HeaderMap, now: i64) -> Result<DelegatedIdentity, AuthError> {
        let auth = get_single_header(headers, "authorization")?;
        let expected_bearer = format!("Bearer {}", self.secrets.token);
        if !ct_equal(auth, &expected_bearer) {
            return Err(AuthError);
        }

        let client = get_single_header(headers, "x-mcp-hub-client-id")?;
        let app = if headers.contains_key("x-mcp-hub-app-id") {
            Some(get_single_header(headers, "x-mcp-hub-app-id")?.to_string())
        } else {
            None
        };
        let timestamp_raw = get_single_header(headers, "x-mcp-hub-client-timestamp")?;
        let nonce = get_single_header(headers, "x-mcp-hub-client-nonce")?;
        let signature = get_single_header(headers, "x-mcp-hub-client-signature")?.to_ascii_lowercase();

        let scopes_raw = get_single_header(headers, "x-mcp-hub-client-scopes")?;
        let scopes: Vec<String> = scopes_raw
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .collect::<BTreeSet<String>>()
            .into_iter()
            .collect();

        if !is_valid_client_id(client) {
            return Err(AuthError);
        }
        if let Some(ref a) = app {
            if !is_valid_app_id(a) {
                return Err(AuthError);
            }
        }
        if timestamp_raw.is_empty()
            || timestamp_raw.len() > 12
            || !timestamp_raw.bytes().all(|b| b.is_ascii_digit())
        {
            return Err(AuthError);
        }
        let timestamp: i64 = timestamp_raw.parse().map_err(|_| AuthError)?;
        if now.abs_diff(timestamp) > MAX_SKEW_SECS as u64 {
            return Err(AuthError);
        }
        if !is_valid_nonce(nonce) || !is_valid_hex64(&signature) {
            return Err(AuthError);
        }
        if scopes.is_empty() || scopes.iter().any(|s| !policy::is_allowed_scope(s)) {
            return Err(AuthError);
        }

        let joined_scopes = scopes.join(",");
        let canonical = match app {
            None => format!("v3\n{}\n{client}\n{timestamp}\n{nonce}\n{joined_scopes}", self.audience),
            Some(ref a) => {
                format!("v4\n{}\n{client}\n{a}\n{timestamp}\n{nonce}\n{joined_scopes}", self.audience)
            }
        };

        let expected_sig = hmac_sha256_hex(&self.secrets.secret, &canonical);
        if !ct_equal(&signature, &expected_sig) {
            return Err(AuthError);
        }

        let mut nonces = self.nonces.lock().unwrap_or_else(|p| p.into_inner());
        nonces.retain(|_, &mut expires| expires >= now);
        // Keep future-skew signatures until their final valid second; capacity fails closed.
        if nonces.contains_key(nonce) || nonces.len() >= self.capacity {
            return Err(AuthError);
        }
        nonces.insert(nonce.to_string(), timestamp + MAX_SKEW_SECS);

        Ok(DelegatedIdentity {
            client: client.to_string(),
            app,
            scopes,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::http::HeaderValue;
    use rand::RngCore;

    const TOKEN: &str = "pairing-secret-for-synthetic-tests-only";
    const SECRET: &str = "delegation-secret-for-synthetic-tests-only";
    const AUDIENCE: &str = "google-workspace";
    const NOW: i64 = 1_763_100_000;

    fn random_nonce() -> String {
        let mut bytes = [0u8; 20];
        rand::thread_rng().fill_bytes(&mut bytes);
        hex::encode(bytes)
    }

    fn signed_headers(
        granted: &str,
        client: &str,
        audience: &str,
        timestamp: i64,
        app: Option<&str>,
    ) -> HeaderMap {
        let nonce = random_nonce();
        signed_headers_with_nonce(granted, client, audience, timestamp, &nonce, app)
    }

    fn signed_headers_with_nonce(
        granted: &str,
        client: &str,
        audience: &str,
        timestamp: i64,
        nonce: &str,
        app: Option<&str>,
    ) -> HeaderMap {
        let list: Vec<String> = granted
            .split(',')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToOwned::to_owned)
            .collect::<BTreeSet<String>>()
            .into_iter()
            .collect();
        let canonical = match app {
            None => format!("v3\n{audience}\n{client}\n{timestamp}\n{nonce}\n{}", list.join(",")),
            Some(a) => {
                format!("v4\n{audience}\n{client}\n{a}\n{timestamp}\n{nonce}\n{}", list.join(","))
            }
        };
        let sig = hmac_sha256_hex(SECRET, &canonical);

        let mut h = HeaderMap::new();
        h.insert(
            "authorization",
            HeaderValue::from_str(&format!("Bearer {TOKEN}")).unwrap(),
        );
        h.insert("x-mcp-hub-client-id", HeaderValue::from_str(client).unwrap());
        h.insert(
            "x-mcp-hub-client-scopes",
            HeaderValue::from_str(granted).unwrap(),
        );
        h.insert(
            "x-mcp-hub-client-timestamp",
            HeaderValue::from_str(&timestamp.to_string()).unwrap(),
        );
        h.insert("x-mcp-hub-client-nonce", HeaderValue::from_str(nonce).unwrap());
        h.insert("x-mcp-hub-client-signature", HeaderValue::from_str(&sig).unwrap());
        if let Some(a) = app {
            h.insert("x-mcp-hub-app-id", HeaderValue::from_str(a).unwrap());
        }
        h
    }

    #[test]
    fn delegation_v3_v4_normalization_auth_audience_expiry_and_replay_parity() {
        let v = Verifier::new(TOKEN, SECRET, AUDIENCE);

        // Scope deduplication + sorting on v3
        let id_v3 = v
            .verify_at(
                &signed_headers(
                    "workspace:write, workspace:read, workspace:read",
                    "alice",
                    AUDIENCE,
                    NOW,
                    None,
                ),
                NOW,
            )
            .unwrap();
        assert_eq!(id_v3.client, "alice");
        assert_eq!(id_v3.app, None);
        assert_eq!(
            id_v3.scopes,
            vec!["workspace:read".to_string(), "workspace:write".to_string()]
        );

        // v4 app-bound signature
        let id_v4 = v
            .verify_at(
                &signed_headers("gmail:read", "bob", AUDIENCE, NOW, Some("mail-app")),
                NOW,
            )
            .unwrap();
        assert_eq!(id_v4.app.as_deref(), Some("mail-app"));

        // Wrong bearer
        let mut wrong_bearer = signed_headers("workspace:read", "alice", AUDIENCE, NOW, None);
        wrong_bearer.insert("authorization", HeaderValue::from_static("Bearer wrong"));
        assert!(v.verify_at(&wrong_bearer, NOW).is_err());

        // Zeroed signature
        let mut zero_sig = signed_headers("workspace:read", "alice", AUDIENCE, NOW, None);
        zero_sig.insert(
            "x-mcp-hub-client-signature",
            HeaderValue::from_str(&"0".repeat(64)).unwrap(),
        );
        assert!(v.verify_at(&zero_sig, NOW).is_err());

        // Wrong audience
        assert!(v
            .verify_at(
                &signed_headers("workspace:read", "alice", "wrong", NOW, None),
                NOW,
            )
            .is_err());

        // Skew > 90s past and future rejected
        assert!(v
            .verify_at(
                &signed_headers("workspace:read", "alice", AUDIENCE, NOW - 91, None),
                NOW,
            )
            .is_err());
        assert!(v
            .verify_at(
                &signed_headers("workspace:read", "alice", AUDIENCE, NOW + 91, None),
                NOW,
            )
            .is_err());

        // Unrecognized or empty scopes rejected
        assert!(v
            .verify_at(&signed_headers("admin", "alice", AUDIENCE, NOW, None), NOW)
            .is_err());
        assert!(v
            .verify_at(&signed_headers("", "alice", AUDIENCE, NOW, None), NOW)
            .is_err());

        // v3 upgraded with injected or empty x-mcp-hub-app-id fails
        let mut injected_app = signed_headers("workspace:read", "alice", AUDIENCE, NOW, None);
        injected_app.insert("x-mcp-hub-app-id", HeaderValue::from_static("injected"));
        assert!(v.verify_at(&injected_app, NOW).is_err());

        let mut empty_app = signed_headers("workspace:read", "alice", AUDIENCE, NOW, None);
        empty_app.insert("x-mcp-hub-app-id", HeaderValue::from_static(""));
        assert!(v.verify_at(&empty_app, NOW).is_err());

        // v4 downgraded by stripping x-mcp-hub-app-id fails
        let mut downgraded_v4 =
            signed_headers("workspace:read", "alice", AUDIENCE, NOW, Some("mail-app"));
        downgraded_v4.remove("x-mcp-hub-app-id");
        assert!(v.verify_at(&downgraded_v4, NOW).is_err());

        // Replay rejected
        let replay = signed_headers("workspace:read", "alice", AUDIENCE, NOW, None);
        assert!(v.verify_at(&replay, NOW).is_ok());
        assert!(v.verify_at(&replay, NOW).is_err());
    }

    #[test]
    fn future_skew_retention_and_bounded_10000_capacity_fail_closed() {
        // Exact match with test/connector.test.ts lines 57-62 (capacity = 1)
        let bounded = Verifier::with_capacity(TOKEN, SECRET, AUDIENCE, 1);
        let future = signed_headers("workspace:read", "alice", AUDIENCE, NOW + 90, None);
        assert!(bounded.verify_at(&future, NOW).is_ok());
        // Still retained at NOW + 179 (final valid second is NOW + 180)
        assert!(bounded.verify_at(&future, NOW + 179).is_err());
        // Fails closed at capacity
        assert!(bounded
            .verify_at(
                &signed_headers("workspace:read", "alice", AUDIENCE, NOW, None),
                NOW
            )
            .is_err());
        // Evicted at NOW + 181 (expires = NOW + 180 < NOW + 181)
        assert!(bounded
            .verify_at(
                &signed_headers("workspace:read", "alice", AUDIENCE, NOW + 181, None),
                NOW + 181
            )
            .is_ok());

        // Full 10,000-entry default capacity test + eviction recovery
        let store_10k = Verifier::new(TOKEN, SECRET, AUDIENCE);
        for i in 0..DEFAULT_REPLAY_CAPACITY {
            let nonce = format!("synthetic-nonce-entry-{i:06}");
            let h = signed_headers_with_nonce("workspace:read", "alice", AUDIENCE, NOW, &nonce, None);
            assert!(store_10k.verify_at(&h, NOW).is_ok(), "entry {i} failed");
        }
        // 10,001st entry within same window fails closed!
        let overflow = signed_headers_with_nonce(
            "workspace:read",
            "alice",
            AUDIENCE,
            NOW,
            "synthetic-nonce-overflow-10001",
            None,
        );
        assert!(store_10k.verify_at(&overflow, NOW).is_err());

        // After expiry (NOW + 91 > NOW + 90), expired entries are evicted and new nonces succeed
        let after_eviction = signed_headers_with_nonce(
            "workspace:read",
            "alice",
            AUDIENCE,
            NOW + 91,
            "synthetic-nonce-after-evict-01",
            None,
        );
        assert!(store_10k.verify_at(&after_eviction, NOW + 91).is_ok());
    }
}

//! Secret leak detection and log/error redaction.
//!
//! Ensures connector pairing tokens, delegation secrets, upstream Google bearer
//! tokens, and OAuth credential material (`access_token`, `refresh_token`,
//! `client_secret`, `private_key`, etc.) never escape in MCP responses or logs.

use std::sync::LazyLock;

use regex::Regex;

static CREDENTIAL_FIELD_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)(?:access_token|refresh_token|client_secret|private_key|id_token|delegation_secret|pairing_token)\s*\\*["']?\s*[:=]"#,
    )
    .expect("valid credential leak regex")
});

static BEARER_REDACT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r#"(?i)(bearer\s+)[A-Za-z0-9._~+/=-]+"#).expect("valid bearer redact regex")
});

static KV_SECRET_REDACT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(
        r#"(?i)((?:access_token|refresh_token|client_secret|private_key|id_token|delegation_secret|pairing_token|authorization)\s*\\*["']?\s*[:=]\s*\\*["']?)([^"'\s\\,}]+)"#,
    )
    .expect("valid kv secret redact regex")
});

/// Returns `true` if `serialized` contains any configured secret literal or
/// matches credential key/value patterns (`src/connector/server.ts` line 87 parity).
pub fn contains_secret_material(serialized: &str, configured_secrets: &[&str]) -> bool {
    for &secret in configured_secrets {
        if !secret.is_empty() && serialized.contains(secret) {
            return true;
        }
    }
    CREDENTIAL_FIELD_RE.is_match(serialized)
}

/// Redact configured secret values, Bearer tokens, and OAuth token fields from any
/// string before diagnostic/error logging.
pub fn redact_text(input: &str, configured_secrets: &[&str]) -> String {
    let mut out = input.to_string();
    for &secret in configured_secrets {
        if !secret.is_empty() && out.contains(secret) {
            out = out.replace(secret, "[REDACTED]");
        }
    }
    let out = BEARER_REDACT_RE.replace_all(&out, "${1}[REDACTED]");
    KV_SECRET_REDACT_RE
        .replace_all(&out, "${1}[REDACTED]")
        .into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const TOK: &str = "pairing-secret-for-synthetic-tests-only";
    const SEC: &str = "delegation-secret-for-synthetic-tests-only";
    const UP: &str = "upstream-secret-for-synthetic-tests-only";

    #[test]
    fn detects_configured_secrets_and_oauth_credential_fields() {
        let secrets = [TOK, SEC, UP];

        assert!(!contains_secret_material(
            r#"{"content":[{"type":"text","text":"Quarterly report summary"}]}"#,
            &secrets
        ));

        for s in secrets {
            assert!(contains_secret_material(&format!("error: {s}"), &secrets));
        }

        for sample in [
            "refresh_token: should-never-escape",
            r#"{"access_token": "ya29.secret"}"#,
            r#"{\"client_secret\":\"GOCSPX-123\"}"#,
            "private_key = -----BEGIN PRIVATE KEY-----",
        ] {
            assert!(
                contains_secret_material(sample, &secrets),
                "expected secret detection for: {sample}"
            );
        }
    }

    #[test]
    fn redacts_secrets_and_bearer_tokens_from_log_strings() {
        let secrets = [TOK, SEC, UP];
        let raw = format!(
            "Upstream failed with Authorization: Bearer {UP}, secret={SEC}, refresh_token: rtok_12345"
        );
        let cleaned = redact_text(&raw, &secrets);
        assert!(!cleaned.contains(TOK));
        assert!(!cleaned.contains(SEC));
        assert!(!cleaned.contains(UP));
        assert!(!cleaned.contains("rtok_12345"));
        assert!(cleaned.contains("[REDACTED]"));
    }
}

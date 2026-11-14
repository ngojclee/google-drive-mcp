//! Closed Google Workspace MCP tool policy embedded at compile time from
//! `../../deploy/google-workspace-tool-catalog.json`.
//!
//! Unknown tools, unauthorized scopes, caller `account` overrides, server-local
//! `uploadFile.localPath`, and invalid `setElementZOrder.operation` values fail closed.

use std::collections::HashMap;
use std::sync::LazyLock;

use serde::Deserialize;
use serde_json::{Map, Value};

pub const ALLOWED_SCOPES: &[&str] = &[
    "workspace:read",
    "workspace:write",
    "gmail:read",
    "gmail:draft:create",
];

/// Closed reviewed catalog embedded directly from `deploy/google-workspace-tool-catalog.json`.
pub const EMBEDDED_CATALOG_JSON: &str =
    include_str!("../../deploy/google-workspace-tool-catalog.json");

/// Explicitly denied upstream tools from `src/connector/policy.ts` (kept for audit & tests).
pub const BLOCKED_TOOLS: &[(&str, &str)] = &[
    ("manage_accounts", "Account administration; all actions denied"),
    ("authGetStatus", "Authentication administration"),
    ("authListScopes", "Authentication administration"),
    ("authTestFileAccess", "Authentication administration"),
    ("downloadFile", "Server filesystem write"),
    ("insertLocalImage", "Server filesystem read"),
    ("insertSlidesLocalImage", "Server filesystem read"),
    ("uploadPdfWithSplit", "Server filesystem read"),
    ("insertImageFromUrl", "Unreviewed server URL fetch"),
    ("insertSlidesImageFromUrl", "Unreviewed URL ingestion"),
    ("replaceSlideImage", "Mixed local path / URL operation; both denied"),
    ("deleteItem", "Destructive operation needs approval contract"),
    ("deleteRange", "Destructive operation needs approval contract"),
    ("deleteComment", "Destructive operation needs approval contract"),
    ("deleteSheet", "Destructive operation needs approval contract"),
    ("deleteDimensionGroup", "Destructive operation needs approval contract"),
    ("deleteGoogleSlide", "Destructive operation needs approval contract"),
    ("deleteSlideElement", "Destructive operation needs approval contract"),
    ("deleteCalendarEvent", "Destructive operation needs approval contract"),
    ("restoreRevision", "Destructive operation needs approval contract"),
    ("addPermission", "Sharing administration"),
    ("updatePermission", "Sharing administration"),
    ("removePermission", "Sharing administration"),
    ("shareFile", "Sharing administration"),
    ("lockFile", "Access administration"),
    ("unlockFile", "Access administration"),
];

#[derive(Debug, Deserialize)]
struct RawCatalogEntry {
    required_scopes: Vec<String>,
}

static POLICY_CATALOG: LazyLock<HashMap<String, Vec<String>>> = LazyLock::new(|| {
    let parsed: HashMap<String, RawCatalogEntry> =
        serde_json::from_str(EMBEDDED_CATALOG_JSON).expect("embedded tool catalog JSON must parse");
    let mut out = HashMap::with_capacity(parsed.len());
    for (name, entry) in parsed {
        assert!(
            !entry.required_scopes.is_empty()
                && entry
                    .required_scopes
                    .iter()
                    .all(|s| is_allowed_scope(s.as_str())),
            "invalid required_scopes for catalog tool {name}"
        );
        out.insert(name, entry.required_scopes);
    }
    out
});

pub fn catalog() -> &'static HashMap<String, Vec<String>> {
    &POLICY_CATALOG
}

pub fn is_allowed_scope(scope: &str) -> bool {
    ALLOWED_SCOPES.contains(&scope)
}

/// Exact parity with `authorized(name, granted, args)` in `src/connector/policy.ts`.
pub fn authorized<S: AsRef<str>>(
    name: &str,
    granted: &[S],
    args: Option<&Map<String, Value>>,
) -> bool {
    let Some(required) = catalog().get(name) else {
        return false;
    };
    if required.is_empty()
        || !required
            .iter()
            .all(|req| granted.iter().any(|g| g.as_ref() == req))
    {
        return false;
    }

    let Some(map) = args else {
        return true;
    };

    // Upstream account selection supports fan-out; connector pins default account only.
    if map.contains_key("account") {
        return false;
    }

    if name == "uploadFile" {
        if map.contains_key("localPath") {
            return false;
        }
        match map.get("contentBase64").and_then(Value::as_str) {
            Some(b64) if !b64.is_empty() => {}
            _ => return false,
        }
    }

    if name == "setElementZOrder" {
        let op = map.get("operation").and_then(Value::as_str).unwrap_or("");
        if !matches!(
            op,
            "BRING_TO_FRONT" | "BRING_FORWARD" | "SEND_BACKWARD" | "SEND_TO_BACK"
        ) {
            return false;
        }
    }

    true
}

/// Strip `account` (and `localPath` on `uploadFile`) from advertised `inputSchema.properties`
/// during `tools/list`, matching `src/connector/server.ts` lines 62-65.
pub fn sanitize_tool_definition(tool: &Value) -> Option<Value> {
    let obj = tool.as_object()?;
    let name = obj.get("name")?.as_str()?;

    let mut out = obj.clone();
    let mut schema = out
        .get("inputSchema")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_else(|| {
            let mut m = Map::new();
            m.insert("type".to_string(), Value::String("object".to_string()));
            m
        });

    let mut props = schema
        .get("properties")
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    props.remove("account");
    if name == "uploadFile" {
        props.remove("localPath");
    }
    schema.insert("properties".to_string(), Value::Object(props));
    out.insert("inputSchema".to_string(), Value::Object(schema));
    Some(Value::Object(out))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn closed_catalog_covers_expected_109_tools_and_blocks_all_denied_tools() {
        assert_eq!(catalog().len(), 109);

        for &(blocked_name, _) in BLOCKED_TOOLS {
            assert!(
                !catalog().contains_key(blocked_name),
                "blocked tool {blocked_name} must not appear in allowed catalog"
            );
            assert!(
                !authorized(blocked_name, ALLOWED_SCOPES, Some(&Map::new())),
                "blocked tool {blocked_name} must be denied"
            );
        }

        assert!(!authorized("futureTool", ALLOWED_SCOPES, Some(&Map::new())));
        assert!(!authorized("__proto__", ALLOWED_SCOPES, Some(&Map::new())));
        assert!(!authorized("constructor", ALLOWED_SCOPES, Some(&Map::new())));
    }

    #[test]
    fn scope_and_argument_gates_fail_closed_matching_node_tests() {
        let empty = Map::new();

        assert!(!authorized("createGmailDraft", &["gmail:read"], Some(&empty)));
        assert!(authorized(
            "createGmailDraft",
            &["gmail:draft:create"],
            Some(&empty)
        ));

        // uploadFile: localPath denied; non-empty contentBase64 required
        let with_local = json!({"localPath": "/config/tokens.json", "contentBase64": "YQ=="})
            .as_object()
            .unwrap()
            .clone();
        assert!(!authorized("uploadFile", &["workspace:write"], Some(&with_local)));

        let empty_b64 = json!({"contentBase64": ""}).as_object().unwrap().clone();
        assert!(!authorized("uploadFile", &["workspace:write"], Some(&empty_b64)));

        let missing_b64 = json!({"name": "doc.txt"}).as_object().unwrap().clone();
        assert!(!authorized("uploadFile", &["workspace:write"], Some(&missing_b64)));

        let valid_upload = json!({"contentBase64": "YQ=="}).as_object().unwrap().clone();
        assert!(authorized("uploadFile", &["workspace:write"], Some(&valid_upload)));

        // setElementZOrder: only 4 allowed operations
        let bad_z = json!({"operation": "DELETE"}).as_object().unwrap().clone();
        assert!(!authorized("setElementZOrder", &["workspace:write"], Some(&bad_z)));
        for op in [
            "BRING_TO_FRONT",
            "BRING_FORWARD",
            "SEND_BACKWARD",
            "SEND_TO_BACK",
        ] {
            let ok_z = json!({"operation": op}).as_object().unwrap().clone();
            assert!(authorized("setElementZOrder", &["workspace:write"], Some(&ok_z)));
        }

        // Write tools denied when caller only holds workspace:read (even for dryRun / resolve)
        let dry_run = json!({"dryRun": true}).as_object().unwrap().clone();
        assert!(!authorized(
            "updateGoogleSheetIfUnchanged",
            &["workspace:read"],
            Some(&dry_run)
        ));
        let resolve = json!({"resolve": true}).as_object().unwrap().clone();
        assert!(!authorized("replyToComment", &["workspace:read"], Some(&resolve)));

        // Caller account selection always denied (string, array, null)
        for bad_acc in [
            json!({"account": ["other"]}),
            json!({"account": "other"}),
            json!({"account": null}),
        ] {
            assert!(!authorized(
                "search",
                &["workspace:read"],
                Some(bad_acc.as_object().unwrap())
            ));
        }
        assert!(authorized("search", &["workspace:read"], Some(&empty)));
    }

    #[test]
    fn sanitize_tool_definition_strips_account_and_upload_local_path() {
        let upload_tool = json!({
            "name": "uploadFile",
            "description": "Upload file",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "account": {"type": "string"},
                    "localPath": {"type": "string"},
                    "contentBase64": {"type": "string"}
                }
            }
        });
        let sanitized = sanitize_tool_definition(&upload_tool).unwrap();
        let props = sanitized["inputSchema"]["properties"].as_object().unwrap();
        assert!(!props.contains_key("account"));
        assert!(!props.contains_key("localPath"));
        assert!(props.contains_key("contentBase64"));
    }
}

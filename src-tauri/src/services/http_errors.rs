//! User-facing wording for a failed HTTP call to an outside service (NetBox).
//!
//! Maps a status (and optional body) to a short, actionable message — auth vs
//! rate limit vs not found vs outage — without echoing the raw payload. Moved out
//! of the removed AI provider code in v2.2 (ADR-029); NetBox was its other user.

/// Turn a non-2xx HTTP status (and optional body) into a short, actionable
/// message. `service` is the human name ("NetBox").
pub fn describe_http_error(service: &str, status: u16, body: &str) -> String {
    let base = match status {
        400 => format!("{service} rejected the request (HTTP 400). The request may be invalid."),
        401 | 403 => format!(
            "Authentication failed for {service} (HTTP {status}). Check that your API key is valid and has access."
        ),
        404 => format!("{service} could not find what was requested (HTTP 404)."),
        408 | 504 => format!("{service} timed out (HTTP {status}). Please try again."),
        429 => format!(
            "{service} rate limit exceeded (HTTP 429). Wait a moment and try again."
        ),
        500..=599 => format!("{service} had a service error (HTTP {status}). Please try again shortly."),
        _ => format!("{service} returned an error (HTTP {status})."),
    };
    match extract_api_message(body) {
        Some(detail) if !detail.is_empty() => format!("{base} ({detail})"),
        _ => base,
    }
}

/// Format a transport-level failure (no HTTP response — DNS, TLS, connection).
pub fn describe_transport_error(service: &str) -> String {
    format!("Could not reach {service}. Check your network connection and try again.")
}

/// Pull a concise human message out of an error body without dumping the whole
/// payload. Recognizes `{"error": {"message": "..."}}`, `{"error": "..."}` and
/// `{"message": "..."}`; otherwise returns a trimmed, length-capped snippet.
fn extract_api_message(body: &str) -> Option<String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(trimmed) {
        if let Some(msg) = v.pointer("/error/message").and_then(|m| m.as_str()) {
            return Some(cap(msg));
        }
        if let Some(msg) = v.get("error").and_then(|m| m.as_str()) {
            return Some(cap(msg));
        }
        if let Some(msg) = v.get("message").and_then(|m| m.as_str()) {
            return Some(cap(msg));
        }
        // Structured but unrecognized shape — don't echo raw JSON at the user.
        return None;
    }
    Some(cap(trimmed))
}

/// Trim a message to a single line and cap its length so a runaway body can't
/// flood the UI.
fn cap(msg: &str) -> String {
    let one_line = msg.replace(['\n', '\r'], " ");
    let one_line = one_line.trim();
    const MAX: usize = 200;
    if one_line.chars().count() > MAX {
        let truncated: String = one_line.chars().take(MAX).collect();
        format!("{truncated}…")
    } else {
        one_line.to_string()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_common_statuses() {
        assert!(describe_http_error("NetBox", 401, "").contains("Authentication failed"));
        assert!(describe_http_error("NetBox", 429, "").contains("rate limit"));
        assert!(describe_http_error("NetBox", 503, "").contains("service error"));
        assert!(describe_http_error("NetBox", 404, "").contains("HTTP 404"));
    }

    #[test]
    fn appends_nested_error_message() {
        let body = r#"{"error": {"message": "token expired", "type": "auth"}}"#;
        let msg = describe_http_error("NetBox", 403, body);
        assert!(msg.contains("Authentication failed"));
        assert!(msg.contains("token expired"));
    }

    #[test]
    fn appends_top_level_message_fields() {
        assert!(
            describe_http_error("NetBox", 400, r#"{"error":"bad filter"}"#).contains("bad filter")
        );
        assert!(describe_http_error("NetBox", 400, r#"{"message":"no site"}"#).contains("no site"));
    }

    #[test]
    fn ignores_unrecognized_json_shape() {
        let msg = describe_http_error("NetBox", 400, r#"{"weird": [1,2,3]}"#);
        assert!(!msg.contains("weird"));
    }

    #[test]
    fn caps_long_plain_body_to_one_line() {
        let long = format!("{}\n{}", "x".repeat(300), "y".repeat(300));
        let msg = describe_http_error("NetBox", 500, &long);
        assert!(msg.chars().count() < 300);
        assert!(msg.contains('…'));
        assert!(!msg.contains('\n'));
    }

    #[test]
    fn transport_error_is_actionable() {
        assert!(describe_transport_error("NetBox").contains("network"));
    }
}

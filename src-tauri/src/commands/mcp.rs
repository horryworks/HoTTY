//! Commands for the MCP bridge (ADR-028). See `services::mcp`.

use serde_json::Value;
use tauri::{AppHandle, State, Window};

use crate::services::mcp::{
    self,
    client_config::{self, ClientKind},
    protocol::MAX_RESULT_BYTES,
    McpState,
};

/// Turn the pipe server on or off. Every window calls this with the shared
/// setting at start-up and on change; repeated calls are harmless.
#[tauri::command]
pub fn mcp_set_enabled(app: AppHandle, enabled: bool) {
    mcp::set_enabled(&app, enabled);
}

/// The text that registers this executable's bridge with `client`, in that
/// client's own config format.
#[tauri::command]
pub fn mcp_client_config(client: ClientKind) -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    Ok(client_config::render(client, &exe.to_string_lossy()))
}

/// How many MCP clients are connected right now.
#[tauri::command]
pub fn mcp_client_count(state: State<'_, McpState>) -> usize {
    state.client_count()
}

/// A window's answer to an `mcp-request` it received. Exactly one of
/// `result` / `error` is meaningful; `error` wins when both are sent.
#[tauri::command]
pub fn mcp_reply(
    window: Window,
    state: State<'_, McpState>,
    request_id: u64,
    result: Option<Value>,
    error: Option<String>,
) -> Result<(), String> {
    let outcome = match error {
        Some(e) => Err(e.chars().take(2000).collect()),
        None => {
            let v = result.unwrap_or(Value::Null);
            if v.to_string().len() > MAX_RESULT_BYTES {
                Err("the answer was too large; ask for fewer lines".into())
            } else {
                Ok(v)
            }
        }
    };
    state.complete(window.label(), request_id, outcome)
}

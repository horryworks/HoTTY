//! Lets Claude Desktop (or any MCP client) read and — with the user's
//! approval — drive HoTTY's terminal tabs. ADR-028.
//!
//! ```text
//! MCP client ─stdio─ hotty.exe --mcp-bridge ─named pipe─ this module ─event─ window
//! ```
//!
//! The direction is one-way: HoTTY answers MCP calls; it never calls another
//! MCP server. The feature is off by default and the pipe does not exist
//! until the user turns it on.
//!
//! This module only transports and routes. The work — reading the xterm
//! buffer, redacting secrets, classifying commands, asking the user — happens
//! in the window that owns the tab (`useMcpBridge.ts`), which is where those
//! pieces already live.

pub mod client_config;
pub mod protocol;

#[cfg(windows)]
pub mod bridge;
#[cfg(windows)]
pub mod pipe;

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, AtomicUsize, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::oneshot;

use crate::services::session_service::SessionOwners;
use protocol::{Route, ToolCall};

/// How long a window gets to answer a call that needs no approval.
const READ_TIMEOUT: Duration = Duration::from_secs(15);
/// How long a call that shows an approval dialog may wait for the user. The
/// window gives up at 120 s, and `send_command` then waits up to 5 s for the
/// output; this leaves room for its answer to arrive.
const APPROVAL_TIMEOUT: Duration = Duration::from_secs(130);
/// Simultaneous MCP clients (Claude Desktop, Claude Code, …).
const MAX_CLIENTS: usize = 4;
/// How often the server tries again for a pipe name someone still holds.
#[cfg(windows)]
const FIRST_INSTANCE_RETRY: Duration = Duration::from_secs(2);

/// Event a window receives for each call it must answer.
pub const REQUEST_EVENT: &str = "mcp-request";
/// Sent to the asked window when a call it has not answered is abandoned
/// (payload: the request id). The window drops that call's approval.
pub const CANCEL_EVENT: &str = "mcp-request-cancelled";
/// Broadcast when the number of connected MCP clients changes.
pub const CLIENTS_EVENT: &str = "mcp-clients";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct RequestPayload<'a> {
    request_id: u64,
    tool: &'a str,
    args: &'a Value,
    /// The MCP client's own name, for the approval dialog. `None` if it gave none.
    client: Option<&'a str>,
}

struct Pending {
    /// The window that was asked; only it may answer.
    label: String,
    tx: oneshot::Sender<Result<Value, String>>,
}

#[derive(Default)]
pub struct McpState {
    pending: Mutex<HashMap<u64, Pending>>,
    next_id: AtomicU64,
    clients: AtomicUsize,
    /// The pipe server while the feature is on.
    server: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
}

impl McpState {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn client_count(&self) -> usize {
        self.clients.load(Ordering::Relaxed)
    }

    /// Deliver a window's answer. Refused when the id is unknown (timed out
    /// or never issued) or when a different window answers.
    pub fn complete(
        &self,
        label: &str,
        request_id: u64,
        result: Result<Value, String>,
    ) -> Result<(), String> {
        let mut map = self.pending.lock().unwrap_or_else(|e| e.into_inner());
        match map.get(&request_id) {
            Some(p) if p.label == label => {}
            Some(_) => return Err("this window was not asked".into()),
            None => return Err("unknown or expired request".into()),
        }
        let p = map.remove(&request_id).expect("checked above");
        let _ = p.tx.send(result);
        Ok(())
    }

    fn register(&self, label: &str) -> (u64, oneshot::Receiver<Result<Value, String>>) {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed) + 1;
        let (tx, rx) = oneshot::channel();
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .insert(
                id,
                Pending {
                    label: label.to_string(),
                    tx,
                },
            );
        (id, rx)
    }

    /// Drop a request; returns the asked window's label if it had not answered.
    fn forget(&self, id: u64) -> Option<String> {
        self.pending
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .remove(&id)
            .map(|p| p.label)
    }
}

/// Forgets one pending request when dropped. If the window had not answered
/// yet — the call timed out, or the client hung up and its call task was
/// aborted — the window is told, so an approval for nobody leaves its screen
/// instead of still sending the command when Allow is pressed.
struct ForgetOnDrop<'a> {
    state: &'a McpState,
    id: u64,
    app: Option<&'a AppHandle>,
}

impl Drop for ForgetOnDrop<'_> {
    fn drop(&mut self) {
        if let (Some(label), Some(app)) = (self.state.forget(self.id), self.app) {
            let _ = app.emit_to(label.as_str(), CANCEL_EVENT, self.id);
        }
    }
}

/// HoTTY's terminal windows: `main` and `win-N`. The AI Chat windows
/// (`win-ai-N`) left with the built-in AI in v2.2; the label stays excluded so a
/// stale one can never be asked for tabs.
pub fn is_terminal_window(label: &str) -> bool {
    label == "main" || (label.starts_with("win-") && !label.starts_with("win-ai-"))
}

/// The window to ask when any terminal window will do: the focused one, else
/// `main`, else the first by label.
fn pick_window(app: &AppHandle) -> Option<String> {
    let mut labels: Vec<(String, bool)> = app
        .webview_windows()
        .into_iter()
        .filter(|(l, _)| is_terminal_window(l))
        .map(|(l, w)| (l, w.is_focused().unwrap_or(false)))
        .collect();
    labels.sort();
    if let Some((l, _)) = labels.iter().find(|(_, f)| *f) {
        return Some(l.clone());
    }
    if labels.iter().any(|(l, _)| l == "main") {
        return Some("main".into());
    }
    labels.into_iter().next().map(|(l, _)| l)
}

/// Ask one window and wait for its answer.
async fn ask_window(app: &AppHandle, label: &str, call: &ToolCall) -> Result<Value, String> {
    let state = app.state::<McpState>();
    let (id, rx) = state.register(label);
    // Removes the entry however this future ends — answered, timed out, or
    // dropped because the client hung up and its call task was aborted (which
    // used to leave the entry in `pending` for good, and its approval on
    // screen). Removing an answered id again is a no-op.
    let _forget = ForgetOnDrop {
        state: &state,
        id,
        app: Some(app),
    };
    let payload = RequestPayload {
        request_id: id,
        tool: &call.tool,
        args: &call.args,
        client: call.client.as_deref(),
    };
    if let Err(e) = app.emit_to(label, REQUEST_EVENT, payload) {
        return Err(format!("could not reach the HoTTY window: {e}"));
    }
    let limit = if call.needs_approval {
        APPROVAL_TIMEOUT
    } else {
        READ_TIMEOUT
    };
    match tokio::time::timeout(limit, rx).await {
        Ok(Ok(r)) => r,
        Ok(Err(_)) => Err("the HoTTY window went away".into()),
        Err(_) => Err(if call.needs_approval {
            "the user did not answer the approval in HoTTY in time".into()
        } else {
            "the HoTTY window did not answer in time".into()
        }),
    }
}

/// Run one validated call and turn the outcome into text for the AI.
pub async fn run_tool(app: &AppHandle, call: ToolCall) -> Result<String, String> {
    match &call.route {
        Route::Session(id) => {
            let owner = app
                .state::<SessionOwners>()
                .get(id)
                .filter(|l| is_terminal_window(l))
                .ok_or_else(|| format!("no tab with session_id `{id}`; call list_sessions"))?;
            ask_window(app, &owner, &call)
                .await
                .map(|v| protocol::result_text(&v))
        }
        Route::AnyWindow => {
            let label = pick_window(app).ok_or("HoTTY has no window open")?;
            ask_window(app, &label, &call)
                .await
                .map(|v| protocol::result_text(&v))
        }
        Route::AllWindows => {
            let answers: Vec<_> = ask_every_window(app, &call)
                .await?
                .into_iter()
                .map(|(_, r)| r)
                .collect();
            Ok(protocol::result_text(&merge_window_answers(answers)))
        }
        Route::PingMonitor(id) => {
            let owner = window_with_monitor(
                app,
                &call,
                "list_ping_monitors",
                "ping_monitors",
                id,
                "Ping Monitor",
            )
            .await?;
            ask_window(app, &owner, &call)
                .await
                .map(|v| protocol::result_text(&v))
        }
        Route::TrafficMonitor(id) => {
            let owner = window_with_monitor(
                app,
                &call,
                "list_interface_traffic",
                "interface_traffic",
                id,
                "Interface Traffic tab",
            )
            .await?;
            ask_window(app, &owner, &call)
                .await
                .map(|v| protocol::result_text(&v))
        }
    }
}

/// The window that has tool tab `id`. Tool tabs (Ping Monitor, Interface
/// Traffic) live only in their window's state, so ask every window for its
/// list (`list_tool`, whose answer holds an array under `key`) and pick the
/// one that names this tab.
async fn window_with_monitor(
    app: &AppHandle,
    call: &ToolCall,
    list_tool: &str,
    key: &str,
    id: &str,
    what: &str,
) -> Result<String, String> {
    let list = ToolCall {
        tool: list_tool.into(),
        args: serde_json::json!({ "in_use_only": true }),
        route: Route::AllWindows,
        needs_approval: false,
        client: call.client.clone(),
    };
    ask_every_window(app, &list)
        .await?
        .into_iter()
        .find(|(_, r)| matches!(r, Ok(v) if lists_monitor(v, key, id)))
        .map(|(label, _)| label)
        .ok_or_else(|| format!("no {what} with monitor_id `{id}`; call {list_tool}"))
}

/// Ask every terminal window at once, so one slow window costs one timeout.
/// Each answer comes back with the window's label.
async fn ask_every_window(
    app: &AppHandle,
    call: &ToolCall,
) -> Result<Vec<(String, Result<Value, String>)>, String> {
    let labels: Vec<String> = app
        .webview_windows()
        .into_keys()
        .filter(|l| is_terminal_window(l))
        .collect();
    if labels.is_empty() {
        return Err("HoTTY has no window open".into());
    }
    let mut set = tokio::task::JoinSet::new();
    for label in labels {
        let (app, call) = (app.clone(), call.clone());
        set.spawn(async move {
            let r = ask_window(&app, &label, &call).await;
            (label, r)
        });
    }
    let mut answers = Vec::new();
    while let Some(r) = set.join_next().await {
        if let Ok(pair) = r {
            answers.push(pair);
        }
    }
    Ok(answers)
}

/// Whether a window's list answer has tool tab `id` in its `key` array.
fn lists_monitor(answer: &Value, key: &str, id: &str) -> bool {
    answer[key]
        .as_array()
        .is_some_and(|ms| ms.iter().any(|m| m["monitor_id"] == id))
}

/// Combine per-window answers to a fan-out call. Each window returns
/// `{ "sessions": [...], ... }`; arrays are concatenated, other fields are
/// taken from the first window that has them. Failed windows are skipped.
fn merge_window_answers(answers: Vec<Result<Value, String>>) -> Value {
    let mut merged = serde_json::Map::new();
    for a in answers.into_iter().flatten() {
        let Value::Object(obj) = a else { continue };
        for (k, v) in obj {
            match (merged.get_mut(&k), v) {
                (Some(Value::Array(dst)), Value::Array(src)) => dst.extend(src),
                (None, v) => {
                    merged.insert(k, v);
                }
                _ => {}
            }
        }
    }
    Value::Object(merged)
}

/// Answer one MCP request line received over the pipe.
pub async fn handle_request(
    app: &AppHandle,
    id: Value,
    method: &str,
    params: Value,
    client: Option<String>,
) -> Value {
    if let Some(local) = protocol::answer_local(&id, method, &params) {
        return local;
    }
    let call = match protocol::parse_tool_call(&params) {
        Ok(c) => ToolCall { client, ..c },
        Err(e) => return protocol::result_response(&id, protocol::tool_text(&e, true)),
    };
    log::info!("mcp: tool call `{}`", call.tool);
    match run_tool(app, call).await {
        Ok(text) => protocol::result_response(&id, protocol::tool_text(&text, false)),
        Err(e) => protocol::result_response(&id, protocol::tool_text(&e, true)),
    }
}

fn set_clients(app: &AppHandle, delta: isize) {
    let state = app.state::<McpState>();
    // Saturating: a disable resets the count to 0 while a client task may
    // still be finishing, and its -1 must not wrap.
    let prev = state
        .clients
        .fetch_update(Ordering::Relaxed, Ordering::Relaxed, |n| {
            Some(n.saturating_add_signed(delta))
        })
        .unwrap_or(0);
    let _ = app.emit(CLIENTS_EVENT, prev.saturating_add_signed(delta));
}

/// Turn the pipe server on or off. Idempotent; every window calls this with
/// the shared setting.
pub fn set_enabled(app: &AppHandle, enabled: bool) {
    let state = app.state::<McpState>();
    let mut server = state.server.lock().unwrap_or_else(|e| e.into_inner());
    match (enabled, server.is_some()) {
        (true, false) => {
            #[cfg(windows)]
            {
                let app2 = app.clone();
                *server = Some(tauri::async_runtime::spawn(
                    async move { serve(app2).await },
                ));
                log::info!("mcp: server on");
            }
        }
        (false, true) => {
            if let Some(h) = server.take() {
                h.abort();
            }
            // Calls still waiting will time out; the client count resets.
            state.clients.store(0, Ordering::Relaxed);
            let _ = app.emit(CLIENTS_EVENT, 0usize);
            log::info!("mcp: server off");
        }
        _ => {}
    }
}

#[cfg(windows)]
async fn serve(app: AppHandle) {
    use tokio::task::JoinSet;

    let name = match pipe::pipe_name() {
        Ok(n) => n,
        Err(e) => {
            log::error!("mcp: cannot name the pipe: {e}");
            return;
        }
    };
    // Dropping the JoinSet (when this task is aborted) aborts every client.
    let mut clients: JoinSet<()> = JoinSet::new();
    let mut first = true;
    let mut warned = false;
    loop {
        let server = match pipe::create_server(&name, first) {
            Ok(s) => s,
            Err(e) if first => {
                // The name is held — by the previous server of a quick off/on,
                // whose aborted task has not closed its instances yet, or by
                // another process. Wait and try again rather than giving up:
                // `McpState.server` still holds this task, so a later
                // `set_enabled(true)` would not start another one.
                if !warned {
                    log::warn!("mcp: pipe is taken, retrying: {e}");
                    warned = true;
                }
                tokio::time::sleep(FIRST_INSTANCE_RETRY).await;
                continue;
            }
            Err(e) => {
                log::warn!("mcp: cannot create pipe instance: {e}");
                tokio::time::sleep(Duration::from_secs(1)).await;
                continue;
            }
        };
        first = false;
        if let Err(e) = server.connect().await {
            log::warn!("mcp: accept failed: {e}");
            continue;
        }
        while clients.try_join_next().is_some() {}
        if clients.len() >= MAX_CLIENTS {
            log::warn!("mcp: too many clients; refusing one");
            drop(server);
            continue;
        }
        let app2 = app.clone();
        clients.spawn(async move {
            set_clients(&app2, 1);
            serve_client(&app2, server).await;
            set_clients(&app2, -1);
        });
    }
}

#[cfg(windows)]
async fn serve_client(app: &AppHandle, server: tokio::net::windows::named_pipe::NamedPipeServer) {
    use tokio::io::{AsyncWriteExt, BufReader};
    use tokio::sync::mpsc;

    let (read, mut write) = tokio::io::split(server);
    let (tx, mut rx) = mpsc::channel::<String>(64);
    let writer = tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            if write.write_all(line.as_bytes()).await.is_err()
                || write.write_all(b"\n").await.is_err()
            {
                break;
            }
        }
    });

    let mut reader = BufReader::new(read);
    let mut calls = tokio::task::JoinSet::new();
    // Set by the bridge's first line (`CLIENT_HELLO`). Cleaned again here:
    // anything running as this user can open the pipe and say anything.
    let mut client: Option<String> = None;
    loop {
        let line = match bridge::read_line(&mut reader).await {
            Ok(Some(l)) => l,
            Ok(None) => break,
            Err(e) => {
                log::warn!("mcp: dropping client: {e}");
                break;
            }
        };
        match protocol::parse_line(&line) {
            Ok(protocol::Incoming::Request { id, method, params }) => {
                let app = app.clone();
                let tx = tx.clone();
                let client = client.clone();
                calls.spawn(async move {
                    let resp = handle_request(&app, id, &method, params, client).await;
                    let _ = tx.send(resp.to_string()).await;
                });
            }
            Ok(protocol::Incoming::Notification { method, params })
                if method == protocol::CLIENT_HELLO =>
            {
                client = protocol::clean_label(params.get("name"));
            }
            Ok(_) => {}
            Err(resp) => {
                let _ = tx.send(resp.to_string()).await;
            }
        }
    }
    calls.abort_all();
    drop(tx);
    let _ = writer.await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn terminal_windows_exclude_ai_chat_and_browser_children() {
        assert!(is_terminal_window("main"));
        assert!(is_terminal_window("win-3"));
        assert!(!is_terminal_window("win-ai-1"));
        assert!(!is_terminal_window("wb-child-1"));
    }

    #[test]
    fn merge_concatenates_arrays_and_skips_failures() {
        let m = merge_window_answers(vec![
            Ok(json!({"sessions":[1,2],"loggingEnabled":true})),
            Err("gone".into()),
            Ok(json!({"sessions":[3],"loggingEnabled":false})),
        ]);
        assert_eq!(m["sessions"], json!([1, 2, 3]));
        assert_eq!(m["loggingEnabled"], json!(true));
    }

    #[test]
    fn finds_the_window_with_a_ping_monitor() {
        let a = json!({"ping_monitors":[{"monitor_id":"pm-1"},{"monitor_id":"pm-2"}]});
        assert!(lists_monitor(&a, "ping_monitors", "pm-2"));
        assert!(!lists_monitor(&a, "ping_monitors", "pm-3"));
        assert!(!lists_monitor(&json!({}), "ping_monitors", "pm-1"));
        let b = json!({"interface_traffic":[{"monitor_id":"if-1"}]});
        assert!(lists_monitor(&b, "interface_traffic", "if-1"));
        assert!(!lists_monitor(&b, "ping_monitors", "if-1"));
    }

    #[test]
    fn only_the_asked_window_may_answer() {
        let s = McpState::new();
        let (id, mut rx) = s.register("main");
        assert!(s.complete("win-2", id, Ok(json!(1))).is_err());
        assert!(s.complete("main", id, Ok(json!(1))).is_ok());
        assert_eq!(rx.try_recv().unwrap().unwrap(), json!(1));
        assert!(
            s.complete("main", id, Ok(json!(1))).is_err(),
            "answered twice"
        );
        assert!(s.complete("main", 999, Ok(json!(1))).is_err());
    }

    #[test]
    fn a_dropped_wait_forgets_its_request() {
        let s = McpState::new();
        let (id, _rx) = s.register("main");
        drop(ForgetOnDrop {
            state: &s,
            id,
            app: None,
        });
        assert!(
            s.pending.lock().unwrap().is_empty(),
            "an abandoned call must not stay pending"
        );
        assert!(s.complete("main", id, Ok(json!(1))).is_err());
    }

    #[test]
    fn forget_reports_only_an_unanswered_request() {
        let s = McpState::new();
        let (id, _rx) = s.register("win-2");
        assert_eq!(s.forget(id).as_deref(), Some("win-2"));
        let (id2, _rx2) = s.register("main");
        s.complete("main", id2, Ok(json!(1))).unwrap();
        assert_eq!(s.forget(id2), None, "an answered call needs no cancel");
    }
}

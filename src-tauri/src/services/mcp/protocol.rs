//! MCP wire format: JSON-RPC 2.0 messages, one per line (the MCP "stdio"
//! transport), plus the tool catalogue and argument validation.
//!
//! Everything here is pure so it can be unit-tested without a pipe or a Tauri
//! runtime. Both ends use it: the bridge (`hotty.exe --mcp-bridge`) answers
//! `initialize` / `tools/list` / `ping` locally, and the app answers
//! `tools/call` after a window has done the work.

use serde_json::{json, Map, Value};

/// Longest line either end accepts. A tool result is capped well below this
/// (see `MAX_RESULT_BYTES`), so only a broken or hostile peer gets near it.
pub const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;

/// Largest JSON result a window may hand back for one tool call.
pub const MAX_RESULT_BYTES: usize = 2 * 1024 * 1024;

/// Longest command `send_command` accepts.
pub const MAX_COMMAND_CHARS: usize = 1024;

/// Longest `purpose` kept, in characters. Longer text is cut, not refused.
pub const MAX_PURPOSE_CHARS: usize = 300;

/// Ping intervals `start_ping_monitor` accepts, in seconds: the Ping Monitor
/// pane's own choices.
pub const PING_INTERVALS_S: &[u64] = &[1, 2, 5, 10, 30, 60];

/// Most targets one `start_ping_monitor` call may set.
pub const MAX_PING_TARGETS: usize = 50;

/// Prefix of a Ping Monitor tab's id (`paneTypes.ts`).
pub const PING_MONITOR_PREFIX: &str = "pm-";

/// Poll intervals `start_interface_traffic` accepts, in seconds: the Interface
/// Traffic pane's own choices. SNMP walks load the device's control-plane CPU,
/// so the floor is 5 s, not the Ping Monitor's 1 s.
pub const TRAFFIC_INTERVALS_S: &[u64] = &[5, 10, 30, 60];

/// Prefix of an Interface Traffic tab's id (`paneTypes.ts`).
pub const TRAFFIC_MONITOR_PREFIX: &str = "if-";

/// Protocol revisions this server speaks. The newest is answered when the
/// client asks for one we do not know.
const SUPPORTED_VERSIONS: &[&str] = &["2025-06-18", "2025-03-26", "2024-11-05"];

pub const SERVER_NAME: &str = "hotty";

/// Text shown to the AI when the app cannot be reached.
pub const NOT_RUNNING_TEXT: &str = "HoTTY is not running, or \"Allow control from AI apps\" \
     is off in HoTTY's Settings (MCP tab). Ask the user to start HoTTY and turn it on.";

// ---------------------------------------------------------------------------
// JSON-RPC helpers
// ---------------------------------------------------------------------------

/// What one incoming line is.
#[derive(Debug, PartialEq)]
pub enum Incoming {
    /// A request: has an `id` and expects exactly one response.
    Request {
        id: Value,
        method: String,
        params: Value,
    },
    /// A notification: no `id`, no response.
    Notification { method: String, params: Value },
    /// A response or anything else we never answer.
    Other,
}

/// Classify one line. `Err` carries the JSON-RPC parse-error response to send
/// back (with a null id, as the spec requires when the id is unknown).
pub fn parse_line(line: &str) -> Result<Incoming, Value> {
    let v: Value = serde_json::from_str(line)
        .map_err(|_| error_response(&Value::Null, -32700, "parse error"))?;
    let Some(obj) = v.as_object() else {
        return Err(error_response(&Value::Null, -32600, "invalid request"));
    };
    let method = obj.get("method").and_then(Value::as_str);
    match (obj.get("id"), method) {
        (Some(id), Some(m)) if !id.is_null() => Ok(Incoming::Request {
            id: id.clone(),
            method: m.to_string(),
            params: obj.get("params").cloned().unwrap_or(Value::Null),
        }),
        (_, Some(m)) => Ok(Incoming::Notification {
            method: m.to_string(),
            params: obj.get("params").cloned().unwrap_or(Value::Null),
        }),
        _ => Ok(Incoming::Other),
    }
}

/// The `id` of a response line, if it is one. The bridge uses it to know
/// which calls are still waiting when the app goes away.
pub fn response_id(line: &str) -> Option<Value> {
    let v: Value = serde_json::from_str(line).ok()?;
    let obj = v.as_object()?;
    if obj.contains_key("method") {
        return None;
    }
    obj.get("id").cloned()
}

pub fn result_response(id: &Value, result: Value) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "result": result })
}

pub fn error_response(id: &Value, code: i64, message: &str) -> Value {
    json!({ "jsonrpc": "2.0", "id": id, "error": { "code": code, "message": message } })
}

/// A `tools/call` result carrying one text block.
pub fn tool_text(text: &str, is_error: bool) -> Value {
    json!({ "content": [{ "type": "text", "text": text }], "isError": is_error })
}

/// Answer the requests that need no app state. Returns `None` for
/// `tools/call`, which the caller must route to the app.
pub fn answer_local(id: &Value, method: &str, params: &Value) -> Option<Value> {
    match method {
        "initialize" => {
            let asked = params.get("protocolVersion").and_then(Value::as_str);
            let version = asked
                .filter(|v| SUPPORTED_VERSIONS.contains(v))
                .unwrap_or(SUPPORTED_VERSIONS[0]);
            Some(result_response(
                id,
                json!({
                    "protocolVersion": version,
                    "capabilities": { "tools": {} },
                    "serverInfo": { "name": SERVER_NAME, "version": env!("CARGO_PKG_VERSION") },
                    "instructions": INSTRUCTIONS,
                }),
            ))
        }
        "ping" => Some(result_response(id, json!({}))),
        "tools/list" => Some(result_response(id, json!({ "tools": tool_catalogue() }))),
        "tools/call" => None,
        _ => Some(error_response(id, -32601, "method not found")),
    }
}

const INSTRUCTIONS: &str = "HoTTY is the user's terminal emulator (SSH, Telnet, serial, WSL, \
local shells). Start with list_sessions to see the open tabs; every other tool takes a \
session_id from that list. To open a new tab, take a host_id from list_hosts: a saved host, \
or one of this PC's local shells (PowerShell, Command Prompt, WSL, Git Bash). Give `purpose` with every call that needs approval: one short \
sentence, in the user's language, saying why you are doing it; the user reads it in the \
approval dialog next to the command. read_screen shows what the user sees; read_new_output returns only \
what arrived since your last read of that tab; send_command returns its own output. \
send_command, send_key (except ctrl_c), \
connect and disconnect each show an approval dialog in HoTTY and wait for the user; a \
refusal comes back as an error. Passwords and keys are never available through these tools. \
To watch whether hosts answer ping, use the Ping Monitor: list_ping_monitors shows each one's \
targets with loss and reply times, start_ping_monitor starts one (approved by the user), \
stop_ping_monitor stops it. To watch a device's interface traffic and errors over SNMP, use \
list_interface_traffic, start_interface_traffic (a host from list_hosts with snmp: true; approved \
by the user) and stop_interface_traffic; the SNMP community never leaves HoTTY.";

// ---------------------------------------------------------------------------
// Tool catalogue
// ---------------------------------------------------------------------------

/// Keys `send_key` may send. Kept to keys that page, stop or confirm — no
/// arbitrary control characters.
pub const SEND_KEYS: &[&str] = &["ctrl_c", "enter", "space", "q", "tab", "esc"];

fn session_arg() -> Value {
    json!({ "type": "string", "description": "A session_id from list_sessions." })
}

fn purpose_arg() -> Value {
    json!({ "type": "string", "maxLength": MAX_PURPOSE_CHARS,
            "description": "Why you are doing this, in one short sentence in the user's \
                            language. Shown to the user in the approval dialog. Always give it." })
}

fn tool(
    name: &str,
    description: &str,
    properties: Value,
    required: &[&str],
    read_only: bool,
) -> Value {
    json!({
        "name": name,
        "description": description,
        "inputSchema": { "type": "object", "properties": properties, "required": required },
        "annotations": { "readOnlyHint": read_only, "destructiveHint": !read_only },
    })
}

pub fn tool_catalogue() -> Vec<Value> {
    vec![
        tool(
            "list_sessions",
            "List the terminal tabs open in HoTTY: session_id, name, pane number, protocol, \
             target host and whether it is connected. Also says whether session logging is on \
             (it applies to every tab and is changed only in HoTTY's Settings).",
            json!({}),
            &[],
            true,
        ),
        tool(
            "read_screen",
            "Read a tab as plain text: the visible screen plus the lines above it.",
            json!({
                "session_id": session_arg(),
                "lines": { "type": "integer", "minimum": 1, "maximum": 2000, "default": 100,
                           "description": "How many lines to return, counted up from the bottom." }
            }),
            &["session_id"],
            true,
        ),
        tool(
            "read_new_output",
            "Return only the output a tab received since your previous read_screen or \
             read_new_output of that tab. The last line may repeat if it was still being written.",
            json!({ "session_id": session_arg() }),
            &["session_id"],
            true,
        ),
        tool(
            "list_hosts",
            "List the saved connections in HoTTY's host tree (id, name, folder, protocol, host), \
             and in local_shells the shells this PC can open without a login (PowerShell, \
             Command Prompt, each WSL distribution, Git Bash). No credentials are returned.",
            json!({ "query": { "type": "string", "description": "Optional filter on name or host." } }),
            &[],
            true,
        ),
        tool(
            "list_logs",
            "List the session log files in HoTTY's log folder, newest first.",
            json!({}),
            &[],
            true,
        ),
        tool(
            "read_log",
            "Read the end of a log file returned by list_logs.",
            json!({
                "path": { "type": "string", "description": "A path from list_logs." },
                "tail_lines": { "type": "integer", "minimum": 1, "maximum": 5000, "default": 200 }
            }),
            &["path"],
            true,
        ),
        tool(
            "focus_tab",
            "Bring a tab to the front in HoTTY.",
            json!({ "session_id": session_arg() }),
            &["session_id"],
            false,
        ),
        tool(
            "send_command",
            "Type one line into a tab and press Enter. The user approves it in HoTTY first. \
             Returns the output once the tab goes quiet (at most 5 s); a note at the end says \
             when it was still running, and read_new_output then gets the rest.",
            json!({
                "session_id": session_arg(),
                "command": { "type": "string", "maxLength": MAX_COMMAND_CHARS,
                             "description": "One line, no line breaks or control characters." },
                "purpose": purpose_arg()
            }),
            &["session_id", "command"],
            false,
        ),
        tool(
            "send_key",
            "Press one key in a tab: ctrl_c (interrupt, no approval), or enter, space, q, tab, \
             esc (approved by the user first).",
            json!({
                "session_id": session_arg(),
                "key": { "type": "string", "enum": SEND_KEYS },
                "purpose": purpose_arg()
            }),
            &["session_id", "key"],
            false,
        ),
        tool(
            "connect",
            "Open a saved host-tree connection, or a local shell, in a new visible tab. The \
             user approves it in HoTTY first; credentials stay inside HoTTY.",
            json!({
                "host_id": { "type": "string", "description": "An id from list_hosts." },
                "purpose": purpose_arg()
            }),
            &["host_id"],
            false,
        ),
        tool(
            "disconnect",
            "Close a tab and its connection. The user approves it in HoTTY first.",
            json!({ "session_id": session_arg(), "purpose": purpose_arg() }),
            &["session_id"],
            false,
        ),
        tool(
            "list_ping_monitors",
            "List HoTTY's Ping Monitor tabs: monitor_id, whether it is running, the interval, \
             and per target the last status (ok, fail, dns = name did not resolve), reply time, \
             TTL, and loss and average reply time over the last 60 pings.",
            json!({}),
            &[],
            true,
        ),
        tool(
            "start_ping_monitor",
            "Ping hosts repeatedly from this PC in a Ping Monitor tab. Without monitor_id a new \
             tab opens; with one, that tab's targets and interval are replaced and it (re)starts. \
             The user approves it in HoTTY first. Read the results with list_ping_monitors.",
            json!({
                "targets": { "type": "array", "minItems": 1, "maxItems": MAX_PING_TARGETS,
                             "items": { "type": "string" },
                             "description": "Host names or IP addresses." },
                "interval_s": { "type": "integer", "enum": PING_INTERVALS_S, "default": 5,
                                "description": "Seconds between pings." },
                "monitor_id": { "type": "string",
                                "description": "Optional: a monitor_id from list_ping_monitors." },
                "purpose": purpose_arg()
            }),
            &["targets"],
            false,
        ),
        tool(
            "stop_ping_monitor",
            "Stop a Ping Monitor tab's pinging. Its tab and last results stay.",
            json!({ "monitor_id": { "type": "string",
                                    "description": "A monitor_id from list_ping_monitors." } }),
            &["monitor_id"],
            false,
        ),
        tool(
            "list_interface_traffic",
            "List HoTTY's Interface Traffic tabs: monitor_id, the device (host_id, address, \
             sysName, uptime), whether it is polling, whether the device answers, and per \
             interface its status, speed, receive / send rate and utilization, and errors and \
             discards since the last poll. Pass monitor_id for one tab; in_use_only (default \
             true) leaves out interfaces that are down.",
            json!({
                "monitor_id": { "type": "string",
                                "description": "Optional: one monitor_id from this list." },
                "in_use_only": { "type": "boolean", "default": true,
                                 "description": "Leave out interfaces whose status is not up." }
            }),
            &[],
            true,
        ),
        tool(
            "start_interface_traffic",
            "Poll a device's interfaces over SNMP in an Interface Traffic tab. host_id is a saved \
             host from list_hosts that has snmp: true; its SNMP login stays in HoTTY. Without \
             monitor_id a new tab opens; with one, that tab switches to this host and (re)starts. \
             The user approves it in HoTTY first. Rates need two polls; read them with \
             list_interface_traffic.",
            json!({
                "host_id": { "type": "string",
                             "description": "A host_id from list_hosts with snmp: true." },
                "interval_s": { "type": "integer", "enum": TRAFFIC_INTERVALS_S, "default": 10,
                                "description": "Seconds between polls." },
                "monitor_id": { "type": "string",
                                "description": "Optional: a monitor_id from list_interface_traffic." },
                "purpose": purpose_arg()
            }),
            &["host_id"],
            false,
        ),
        tool(
            "stop_interface_traffic",
            "Stop an Interface Traffic tab's polling. Its tab and last results stay.",
            json!({ "monitor_id": { "type": "string",
                                    "description": "A monitor_id from list_interface_traffic." } }),
            &["monitor_id"],
            false,
        ),
    ]
}

// ---------------------------------------------------------------------------
// Validated calls
// ---------------------------------------------------------------------------

/// Where a call has to be answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Route {
    /// The window that owns this session.
    Session(String),
    /// Every terminal window; results are concatenated.
    AllWindows,
    /// One terminal window (the focused one, else `main`).
    AnyWindow,
    /// The window that has this Ping Monitor tab.
    PingMonitor(String),
    /// The window that has this Interface Traffic tab.
    TrafficMonitor(String),
}

/// A checked `tools/call`, ready to hand to a window.
#[derive(Debug, Clone, PartialEq)]
pub struct ToolCall {
    pub tool: String,
    /// Arguments after validation, with defaults filled in.
    pub args: Value,
    pub route: Route,
    /// Whether the window will show an approval dialog (decides the timeout).
    pub needs_approval: bool,
    /// Who is calling, as the MCP client named itself (`clientInfo`). Shown in
    /// the approval dialog; a label only, never trusted for anything else.
    pub client: Option<String>,
}

/// Notification the bridge sends first on every pipe connection, carrying
/// the MCP client's name from `initialize`.
pub const CLIENT_HELLO: &str = "notifications/hotty/client";

/// Longest client label kept, in characters.
const MAX_CLIENT_LABEL: usize = 48;

/// Clean a client-supplied label for display: no control characters,
/// collapsed whitespace, bounded length. `None` when nothing is left.
pub fn clean_label(v: Option<&Value>) -> Option<String> {
    clean_text(v?.as_str()?, MAX_CLIENT_LABEL)
}

/// One display line from caller-supplied text: control and invisible
/// formatting characters (bidi overrides and the like) dropped, whitespace
/// collapsed, cut to `max` characters. `None` when nothing is left.
fn clean_text(raw: &str, max: usize) -> Option<String> {
    let words: Vec<String> = raw
        .split(|c: char| c.is_whitespace() || c.is_control())
        .map(|w| {
            w.chars()
                .filter(|c| !is_format_char(*c) && (c.is_whitespace() || !is_blank_char(*c)))
                .collect::<String>()
        })
        .filter(|w| !w.is_empty())
        .collect();
    let joined = words.join(" ");
    let out: String = joined.chars().take(max).collect();
    (!out.is_empty()).then_some(out)
}

/// The optional `purpose` argument, cleaned for the approval dialog.
/// Absent or blank gives `None`; a non-string is an error.
fn purpose(args: &Map<String, Value>) -> Result<Option<String>, String> {
    match args.get("purpose") {
        None | Some(Value::Null) => Ok(None),
        Some(Value::String(s)) => Ok(clean_text(s, MAX_PURPOSE_CHARS)),
        Some(_) => Err("`purpose` must be a string".into()),
    }
}

/// The label for an `initialize` request's `clientInfo`: `name version`.
pub fn client_label(params: &Value) -> Option<String> {
    let info = params.get("clientInfo")?;
    let name = clean_label(info.get("name"))?;
    match clean_label(info.get("version")) {
        Some(ver) => clean_label(Some(&Value::String(format!("{name} {ver}")))),
        None => Some(name),
    }
}

/// Id prefix of the AI worker sessions (no tab) that v2.2 removed (ADR-029).
/// Nothing mints it now; still refused, so an id of a tab-less session can
/// never be driven from an AI app.
const WORKER_SESSION_PREFIX: &str = "h-";

fn str_arg<'a>(args: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("missing string argument `{key}`"))
}

fn session_id(args: &Map<String, Value>) -> Result<String, String> {
    let id = str_arg(args, "session_id")?;
    if id.is_empty() || id.len() > 200 || id.chars().any(char::is_control) {
        return Err("invalid session_id; use one from list_sessions".into());
    }
    if id.starts_with(WORKER_SESSION_PREFIX) {
        return Err("that session has no tab; use a session_id from list_sessions".into());
    }
    Ok(id.to_string())
}

fn bool_arg(args: &Map<String, Value>, key: &str, default: bool) -> Result<bool, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => v
            .as_bool()
            .ok_or_else(|| format!("`{key}` must be true or false")),
    }
}

fn int_arg(
    args: &Map<String, Value>,
    key: &str,
    min: u64,
    max: u64,
    default: u64,
) -> Result<u64, String> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(default),
        Some(v) => {
            let n = v
                .as_u64()
                .ok_or_else(|| format!("`{key}` must be a whole number"))?;
            if n < min || n > max {
                return Err(format!("`{key}` must be between {min} and {max}"));
            }
            Ok(n)
        }
    }
}

/// Check a command line: one line, printable, bounded.
pub fn validate_command(cmd: &str) -> Result<(), String> {
    if cmd.trim().is_empty() {
        return Err("command is empty".into());
    }
    if cmd.chars().count() > MAX_COMMAND_CHARS {
        return Err(format!(
            "command is longer than {MAX_COMMAND_CHARS} characters"
        ));
    }
    if cmd.chars().any(char::is_control) {
        return Err(
            "command must be one line without control characters; send each line with its own send_command"
                .into(),
        );
    }
    if cmd.chars().any(is_format_char) {
        return Err("command must not contain invisible formatting characters".into());
    }
    if cmd.chars().any(is_blank_char) {
        return Err("command must not contain blank characters other than a normal space".into());
    }
    Ok(())
}

/// Characters that show as nothing but empty room, other than a normal space:
/// Unicode spaces and line separators, and letters with a blank glyph (Hangul
/// fillers, the empty Braille cell). A long run of them pushes the end of a
/// command out of sight in the approval dialog. Mirrored in `mcpTools.ts`.
fn is_blank_char(c: char) -> bool {
    matches!(
        c as u32,
        0x00A0
            | 0x115F..=0x1160
            | 0x1680
            | 0x2000..=0x200A
            | 0x2028..=0x2029
            | 0x202F
            | 0x205F
            | 0x2800
            | 0x3000
            | 0x3164
            | 0xFFA0
    )
}

/// Unicode general category Cf: invisible formatting characters such as
/// zero-width spaces and bidi overrides. Refused in commands because they
/// can make the text in the approval dialog read differently from what is
/// sent (e.g. U+202E reversing the rest of the line).
fn is_format_char(c: char) -> bool {
    matches!(
        c as u32,
        0x00AD
            | 0x0600..=0x0605
            | 0x061C
            | 0x06DD
            | 0x070F
            | 0x0890..=0x0891
            | 0x08E2
            | 0x180E
            | 0x200B..=0x200F
            | 0x202A..=0x202E
            | 0x2060..=0x2064
            | 0x2066..=0x206F
            | 0xFEFF
            | 0xFFF9..=0xFFFB
            | 0x110BD
            | 0x110CD
            | 0x13430..=0x1343F
            | 0x1BCA0..=0x1BCA3
            | 0x1D173..=0x1D17A
            | 0xE0001
            | 0xE0020..=0xE007F
    )
}

/// A `monitor_id`: the id of a tool tab whose ids start with `prefix`.
fn monitor_id(args: &Map<String, Value>, prefix: &str, list_tool: &str) -> Result<String, String> {
    let id = str_arg(args, "monitor_id")?;
    if !id.starts_with(prefix) || id.len() > 100 || id.chars().any(char::is_control) {
        return Err(format!("invalid monitor_id; use one from {list_tool}"));
    }
    Ok(id.to_string())
}

/// A `host_id` from `list_hosts`.
fn host_id(args: &Map<String, Value>) -> Result<String, String> {
    let host = str_arg(args, "host_id")?;
    if host.is_empty() || host.len() > 200 || host.chars().any(char::is_control) {
        return Err("invalid host_id; use one from list_hosts".into());
    }
    Ok(host.to_string())
}

/// The `targets` of `start_ping_monitor`: each a host name or IP address the
/// OS `ping` may take, duplicates (ignoring case) dropped, order kept.
fn ping_targets(args: &Map<String, Value>) -> Result<Vec<String>, String> {
    let list = args
        .get("targets")
        .and_then(Value::as_array)
        .ok_or("`targets` must be a list of host names or IP addresses")?;
    let mut out: Vec<String> = Vec::new();
    for v in list {
        let t = v.as_str().ok_or("each target must be a string")?.trim();
        if !crate::services::net_validation::is_valid_host_target(t) {
            // Bounded and stripped of controls: the text goes back to the client only.
            let shown = clean_text(t, 60).unwrap_or_default();
            return Err(format!(
                "`{shown}` is not a host name or IP address; give names like sw-01.example.com or addresses like 192.0.2.1"
            ));
        }
        if !out.iter().any(|x| x.eq_ignore_ascii_case(t)) {
            out.push(t.to_string());
        }
    }
    if out.is_empty() {
        return Err("`targets` is empty; give at least one host".into());
    }
    if out.len() > MAX_PING_TARGETS {
        return Err(format!("at most {MAX_PING_TARGETS} targets"));
    }
    Ok(out)
}

/// Validate a `tools/call` params object.
pub fn parse_tool_call(params: &Value) -> Result<ToolCall, String> {
    let name = params
        .get("name")
        .and_then(Value::as_str)
        .ok_or("missing tool name")?;
    let empty = Map::new();
    let raw_args = match params.get("arguments") {
        None | Some(Value::Null) => &empty,
        Some(Value::Object(m)) => m,
        Some(_) => return Err("arguments must be an object".into()),
    };
    let args = raw_args;

    let session_only = |approval: bool| -> Result<(Value, Route, bool), String> {
        let id = session_id(args)?;
        Ok((json!({ "session_id": id }), Route::Session(id), approval))
    };

    let (mut args, route, needs_approval) = match name {
        "list_sessions" => (json!({}), Route::AllWindows, false),
        "list_logs" => (json!({}), Route::AnyWindow, false),
        "read_screen" => {
            let id = session_id(args)?;
            let lines = int_arg(args, "lines", 1, 2000, 100)?;
            (
                json!({ "session_id": id, "lines": lines }),
                Route::Session(id),
                false,
            )
        }
        "read_new_output" | "focus_tab" => session_only(false)?,
        "disconnect" => session_only(true)?,
        "list_hosts" => {
            let query = match args.get("query") {
                None | Some(Value::Null) => String::new(),
                Some(Value::String(s)) if s.chars().count() <= 200 => s.clone(),
                Some(_) => return Err("`query` must be a string of up to 200 characters".into()),
            };
            (json!({ "query": query }), Route::AnyWindow, false)
        }
        "read_log" => {
            let path = str_arg(args, "path")?;
            if path.is_empty() || path.len() > 1024 || path.chars().any(char::is_control) {
                return Err("invalid path; use a path from list_logs".into());
            }
            let tail = int_arg(args, "tail_lines", 1, 5000, 200)?;
            (
                json!({ "path": path, "tail_lines": tail }),
                Route::AnyWindow,
                false,
            )
        }
        "send_command" => {
            let id = session_id(args)?;
            let cmd = str_arg(args, "command")?;
            validate_command(cmd)?;
            (
                json!({ "session_id": id, "command": cmd }),
                Route::Session(id),
                true,
            )
        }
        "send_key" => {
            let id = session_id(args)?;
            let key = str_arg(args, "key")?;
            if !SEND_KEYS.contains(&key) {
                return Err(format!("`key` must be one of: {}", SEND_KEYS.join(", ")));
            }
            let approval = key != "ctrl_c";
            (
                json!({ "session_id": id, "key": key }),
                Route::Session(id),
                approval,
            )
        }
        "connect" => (json!({ "host_id": host_id(args)? }), Route::AnyWindow, true),
        "list_ping_monitors" => (json!({}), Route::AllWindows, false),
        "start_ping_monitor" => {
            let targets = ping_targets(args)?;
            let interval = int_arg(args, "interval_s", 1, 60, 5)?;
            if !PING_INTERVALS_S.contains(&interval) {
                let allowed: Vec<String> = PING_INTERVALS_S.iter().map(u64::to_string).collect();
                return Err(format!(
                    "`interval_s` must be one of: {}",
                    allowed.join(", ")
                ));
            }
            let route = match args.get("monitor_id") {
                None | Some(Value::Null) => Route::AnyWindow,
                Some(_) => {
                    Route::PingMonitor(monitor_id(args, PING_MONITOR_PREFIX, "list_ping_monitors")?)
                }
            };
            let mut a = json!({ "targets": targets, "interval_s": interval });
            if let Route::PingMonitor(id) = &route {
                a["monitor_id"] = Value::String(id.clone());
            }
            (a, route, true)
        }
        "stop_ping_monitor" => {
            let id = monitor_id(args, PING_MONITOR_PREFIX, "list_ping_monitors")?;
            (json!({ "monitor_id": id }), Route::PingMonitor(id), false)
        }
        "list_interface_traffic" => {
            let mut a = json!({ "in_use_only": bool_arg(args, "in_use_only", true)? });
            if !matches!(args.get("monitor_id"), None | Some(Value::Null)) {
                a["monitor_id"] = Value::String(monitor_id(
                    args,
                    TRAFFIC_MONITOR_PREFIX,
                    "list_interface_traffic",
                )?);
            }
            (a, Route::AllWindows, false)
        }
        "start_interface_traffic" => {
            let host = host_id(args)?;
            let interval = int_arg(args, "interval_s", 5, 60, 10)?;
            if !TRAFFIC_INTERVALS_S.contains(&interval) {
                let allowed: Vec<String> = TRAFFIC_INTERVALS_S.iter().map(u64::to_string).collect();
                return Err(format!(
                    "`interval_s` must be one of: {}",
                    allowed.join(", ")
                ));
            }
            let route = match args.get("monitor_id") {
                None | Some(Value::Null) => Route::AnyWindow,
                Some(_) => Route::TrafficMonitor(monitor_id(
                    args,
                    TRAFFIC_MONITOR_PREFIX,
                    "list_interface_traffic",
                )?),
            };
            let mut a = json!({ "host_id": host, "interval_s": interval });
            if let Route::TrafficMonitor(id) = &route {
                a["monitor_id"] = Value::String(id.clone());
            }
            (a, route, true)
        }
        "stop_interface_traffic" => {
            let id = monitor_id(args, TRAFFIC_MONITOR_PREFIX, "list_interface_traffic")?;
            (
                json!({ "monitor_id": id }),
                Route::TrafficMonitor(id),
                false,
            )
        }
        other => return Err(format!("unknown tool `{other}`")),
    };
    if matches!(
        name,
        "send_command"
            | "send_key"
            | "connect"
            | "disconnect"
            | "start_ping_monitor"
            | "start_interface_traffic"
    ) {
        if let Some(p) = purpose(raw_args)? {
            args["purpose"] = Value::String(p);
        }
    }
    Ok(ToolCall {
        tool: name.to_string(),
        args,
        route,
        needs_approval,
        client: None,
    })
}

/// Turn a window's JSON answer into tool-result text. Strings pass through;
/// anything else is pretty-printed.
pub fn result_text(v: &Value) -> String {
    match v {
        Value::String(s) => s.clone(),
        other => serde_json::to_string_pretty(other).unwrap_or_default(),
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn client_labels_are_cleaned_and_bounded() {
        let p = json!({"clientInfo":{"name":"claude-ai","version":"0.1.0"}});
        assert_eq!(client_label(&p).as_deref(), Some("claude-ai 0.1.0"));
        let p = json!({"clientInfo":{"name":"  Visual\u{1b}[31m  Studio\nCode "}});
        assert_eq!(client_label(&p).as_deref(), Some("Visual [31m Studio Code"));
        assert_eq!(client_label(&json!({"clientInfo":{"name":" \t "}})), None);
        assert_eq!(client_label(&json!({})), None);
        let long = "x".repeat(500);
        assert_eq!(
            clean_label(Some(&json!(long))).unwrap().chars().count(),
            MAX_CLIENT_LABEL
        );
        assert_eq!(clean_label(Some(&json!(5))), None);
    }

    #[test]
    fn parses_requests_notifications_and_garbage() {
        let r = parse_line(r#"{"jsonrpc":"2.0","id":7,"method":"tools/list"}"#).unwrap();
        assert_eq!(
            r,
            Incoming::Request {
                id: json!(7),
                method: "tools/list".into(),
                params: Value::Null
            }
        );
        assert_eq!(
            parse_line(r#"{"jsonrpc":"2.0","method":"notifications/initialized"}"#).unwrap(),
            Incoming::Notification {
                method: "notifications/initialized".into(),
                params: Value::Null
            }
        );
        assert_eq!(
            parse_line(r#"{"jsonrpc":"2.0","id":1,"result":{}}"#).unwrap(),
            Incoming::Other
        );
        let err = parse_line("not json").unwrap_err();
        assert_eq!(err["error"]["code"], -32700);
        assert_eq!(parse_line("[1]").unwrap_err()["error"]["code"], -32600);
    }

    #[test]
    fn response_id_ignores_requests() {
        assert_eq!(
            response_id(r#"{"jsonrpc":"2.0","id":"a","result":{}}"#),
            Some(json!("a"))
        );
        assert_eq!(
            response_id(r#"{"jsonrpc":"2.0","id":1,"method":"x"}"#),
            None
        );
    }

    #[test]
    fn initialize_echoes_a_known_version_and_falls_back_otherwise() {
        let r = answer_local(
            &json!(1),
            "initialize",
            &json!({"protocolVersion":"2024-11-05"}),
        )
        .unwrap();
        assert_eq!(r["result"]["protocolVersion"], "2024-11-05");
        let r = answer_local(
            &json!(1),
            "initialize",
            &json!({"protocolVersion":"1999-01-01"}),
        )
        .unwrap();
        assert_eq!(r["result"]["protocolVersion"], SUPPORTED_VERSIONS[0]);
        assert!(answer_local(&json!(1), "tools/call", &Value::Null).is_none());
        assert_eq!(
            answer_local(&json!(1), "nope", &Value::Null).unwrap()["error"]["code"],
            -32601
        );
    }

    #[test]
    fn catalogue_names_match_the_parser() {
        for t in tool_catalogue() {
            let name = t["name"].as_str().unwrap();
            let mut args = json!({"session_id":"s1","command":"show version","key":"enter",
                                  "host_id":"h1","path":"C:/logs/a.txt",
                                  "targets":["192.0.2.1"],"monitor_id":"pm-1"});
            if name == "list_hosts" {
                args = json!({});
            }
            if name.ends_with("_interface_traffic") {
                args["monitor_id"] = json!("if-1");
            }
            let call = parse_tool_call(&json!({"name": name, "arguments": args}));
            assert!(call.is_ok(), "{name}: {call:?}");
        }
    }

    #[test]
    fn approval_is_required_for_everything_that_reaches_a_device() {
        let needs = |name: &str, extra: Value| {
            let mut args = json!({"session_id":"s1"});
            args.as_object_mut()
                .unwrap()
                .extend(extra.as_object().unwrap().clone());
            parse_tool_call(&json!({"name": name, "arguments": args}))
                .unwrap()
                .needs_approval
        };
        assert!(needs("send_command", json!({"command":"show run"})));
        assert!(needs("send_key", json!({"key":"enter"})));
        assert!(!needs("send_key", json!({"key":"ctrl_c"})));
        assert!(needs("disconnect", json!({})));
        assert!(!needs("read_screen", json!({})));
        let c = parse_tool_call(&json!({"name":"connect","arguments":{"host_id":"x"}})).unwrap();
        assert!(c.needs_approval);
        // A local shell opens through the same approval-gated connect.
        let c = parse_tool_call(
            &json!({"name":"connect","arguments":{"host_id":"local:wsl:Ubuntu-24.04"}}),
        )
        .unwrap();
        assert!(c.needs_approval);
        assert_eq!(c.args["host_id"], "local:wsl:Ubuntu-24.04");
    }

    #[test]
    fn send_command_refuses_multiline_and_control_characters() {
        for bad in ["show run\nreload", "a\rb", "x\u{1b}[A", "\u{3}", "   ", ""] {
            assert!(validate_command(bad).is_err(), "{bad:?}");
        }
        assert!(validate_command(&"a".repeat(MAX_COMMAND_CHARS + 1)).is_err());
        assert!(validate_command("show interfaces | include up").is_ok());
    }

    #[test]
    fn send_command_refuses_invisible_formatting_characters() {
        for bad in [
            "show clock\u{202E}daoler",
            "show\u{200B} run",
            "\u{FEFF}show ver",
            "show\u{2066}x\u{2069}",
            "show\u{E0041}",
            "show\u{00AD}run",
            "show\u{85}run",
        ] {
            assert!(validate_command(bad).is_err(), "{bad:?}");
        }
        // Ordinary non-ASCII text a device might take stays allowed.
        assert!(validate_command("description Büro-Switch 東京").is_ok());
        for blank in [
            '\u{00A0}', '\u{115F}', '\u{1160}', '\u{2003}', '\u{2028}', '\u{2800}', '\u{3000}',
            '\u{3164}', '\u{FFA0}',
        ] {
            let bad = format!("show version{blank}; reload");
            assert!(validate_command(&bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn purpose_is_cleaned_and_kept_only_for_approved_tools() {
        let call = |name: &str, purpose: Value| {
            parse_tool_call(&json!({"name": name, "arguments": {
                "session_id":"s1","command":"show run","key":"enter","host_id":"h1",
                "purpose": purpose}}))
        };
        let c = call(
            "send_command",
            json!("  Check the\nrunning config\u{202E} "),
        )
        .unwrap();
        assert_eq!(c.args["purpose"], "Check the running config");
        for name in ["send_key", "connect", "disconnect"] {
            assert_eq!(
                call(name, json!("why")).unwrap().args["purpose"],
                "why",
                "{name}"
            );
        }
        // Read-only tools never carry it.
        assert!(call("read_screen", json!("why"))
            .unwrap()
            .args
            .get("purpose")
            .is_none());
        // Absent, null or blank: no purpose, and the call still goes through.
        assert!(call("send_command", Value::Null)
            .unwrap()
            .args
            .get("purpose")
            .is_none());
        assert!(call("send_command", json!(" \u{200B} "))
            .unwrap()
            .args
            .get("purpose")
            .is_none());
        assert!(call("send_command", json!(5)).is_err());
        let long = call("send_command", json!("x".repeat(1000))).unwrap();
        assert_eq!(
            long.args["purpose"].as_str().unwrap().chars().count(),
            MAX_PURPOSE_CHARS
        );
    }

    #[test]
    fn send_key_is_limited_to_the_list() {
        let r = parse_tool_call(
            &json!({"name":"send_key","arguments":{"session_id":"s","key":"ctrl_d"}}),
        );
        assert!(r.is_err());
    }

    #[test]
    fn worker_sessions_and_bad_ids_are_refused() {
        let r = parse_tool_call(&json!({"name":"read_screen","arguments":{"session_id":"h-123"}}));
        assert!(r.unwrap_err().contains("no tab"));
        let r = parse_tool_call(&json!({"name":"read_screen","arguments":{"session_id":"a\nb"}}));
        assert!(r.is_err());
        let r = parse_tool_call(&json!({"name":"read_screen","arguments":{}}));
        assert!(r.is_err());
    }

    /// A small local model recovers from a bad call only if the error says
    /// which tool gives a valid value, so each refusal names it.
    #[test]
    fn bad_arguments_name_the_tool_that_gives_a_valid_one() {
        let err = |name: &str, args: Value| {
            parse_tool_call(&json!({ "name": name, "arguments": args })).unwrap_err()
        };
        assert!(err("read_screen", json!({ "session_id": "a\nb" })).contains("list_sessions"));
        assert!(err("read_log", json!({ "path": "" })).contains("list_logs"));
        assert!(err("connect", json!({ "host_id": "" })).contains("list_hosts"));
        assert!(err(
            "send_command",
            json!({ "session_id": "s1", "command": "a\nb" })
        )
        .contains("its own send_command"));
    }

    #[test]
    fn numeric_ranges_and_defaults() {
        let c =
            parse_tool_call(&json!({"name":"read_screen","arguments":{"session_id":"s"}})).unwrap();
        assert_eq!(c.args["lines"], 100);
        let r = parse_tool_call(
            &json!({"name":"read_screen","arguments":{"session_id":"s","lines":0}}),
        );
        assert!(r.is_err());
        let r = parse_tool_call(
            &json!({"name":"read_screen","arguments":{"session_id":"s","lines":"5"}}),
        );
        assert!(r.is_err());
        let r = parse_tool_call(
            &json!({"name":"read_log","arguments":{"path":"a.txt","tail_lines":9999}}),
        );
        assert!(r.is_err());
    }

    #[test]
    fn routes() {
        let c = parse_tool_call(&json!({"name":"list_sessions"})).unwrap();
        assert_eq!(c.route, Route::AllWindows);
        let c =
            parse_tool_call(&json!({"name":"focus_tab","arguments":{"session_id":"s9"}})).unwrap();
        assert_eq!(c.route, Route::Session("s9".into()));
        let c =
            parse_tool_call(&json!({"name":"list_hosts","arguments":{"query":"core"}})).unwrap();
        assert_eq!(c.route, Route::AnyWindow);
        assert!(parse_tool_call(&json!({"name":"rm_rf"})).is_err());
        assert!(parse_tool_call(&json!({"name":"list_hosts","arguments":[1]})).is_err());
    }

    #[test]
    fn interface_traffic_calls_are_checked_and_routed() {
        let start = |args: Value| {
            parse_tool_call(&json!({"name":"start_interface_traffic","arguments": args}))
        };
        let c = start(json!({"host_id":"h1","purpose":"check uplink"})).unwrap();
        assert!(c.needs_approval);
        assert_eq!(c.route, Route::AnyWindow);
        assert_eq!(
            c.args,
            json!({"host_id":"h1","interval_s":10,"purpose":"check uplink"})
        );
        let c = start(json!({"host_id":"h1","interval_s":30,"monitor_id":"if-abc"})).unwrap();
        assert_eq!(c.route, Route::TrafficMonitor("if-abc".into()));
        assert_eq!(c.args["monitor_id"], "if-abc");
        // Refused: no host, a 1 s interval (below the SNMP floor), a ping tab's id.
        assert!(start(json!({})).is_err());
        assert!(start(json!({"host_id":"h1","interval_s":1})).is_err());
        assert!(start(json!({"host_id":"h1","interval_s":20}))
            .unwrap_err()
            .contains("5, 10, 30, 60"));
        assert!(start(json!({"host_id":"h1","monitor_id":"pm-1"}))
            .unwrap_err()
            .contains("list_interface_traffic"));
        // No SNMP login can be passed in: unknown arguments are not forwarded.
        let c = start(json!({"host_id":"h1","community":"public"})).unwrap();
        assert!(c.args.get("community").is_none());

        let s = parse_tool_call(
            &json!({"name":"stop_interface_traffic","arguments":{"monitor_id":"if-1"}}),
        )
        .unwrap();
        assert!(!s.needs_approval);
        assert_eq!(s.route, Route::TrafficMonitor("if-1".into()));
        let l = parse_tool_call(&json!({"name":"list_interface_traffic"})).unwrap();
        assert_eq!(l.route, Route::AllWindows);
        assert_eq!(l.args, json!({"in_use_only": true}));
        let l = parse_tool_call(&json!({"name":"list_interface_traffic","arguments":{"monitor_id":"if-2","in_use_only":false}}))
            .unwrap();
        assert_eq!(l.args, json!({"in_use_only": false, "monitor_id": "if-2"}));
        assert!(parse_tool_call(
            &json!({"name":"list_interface_traffic","arguments":{"in_use_only":"no"}})
        )
        .is_err());
    }

    #[test]
    fn ping_monitor_calls_are_checked_and_routed() {
        let call =
            |args: Value| parse_tool_call(&json!({"name":"start_ping_monitor","arguments": args}));
        // New tab: any window, approval, default interval, duplicates dropped.
        let c = call(json!({"targets":[" 192.0.2.1","sw-01.example.com","SW-01.example.com"]}))
            .unwrap();
        assert!(c.needs_approval);
        assert_eq!(c.route, Route::AnyWindow);
        assert_eq!(c.args["targets"], json!(["192.0.2.1", "sw-01.example.com"]));
        assert_eq!(c.args["interval_s"], 5);
        assert!(c.args.get("monitor_id").is_none());
        // An existing tab goes to the window that has it.
        let c = call(
            json!({"targets":["2001:db8::1"],"monitor_id":"pm-abc","interval_s":30,
                            "purpose":"check the uplink"}),
        )
        .unwrap();
        assert_eq!(c.route, Route::PingMonitor("pm-abc".into()));
        assert_eq!(c.args["monitor_id"], "pm-abc");
        assert_eq!(c.args["purpose"], "check the uplink");
        // Refused: no targets, shell metacharacters, a flag, unknown interval, not a ping tab.
        assert!(call(json!({"targets":[]})).is_err());
        assert!(call(json!({"targets":"192.0.2.1"})).is_err());
        assert!(call(json!({"targets":["a;calc"]}))
            .unwrap_err()
            .contains("not a host name"));
        assert!(call(json!({"targets":["-t"]})).is_err());
        assert!(call(json!({"targets":[5]})).is_err());
        assert!(call(json!({"targets":["192.0.2.1"],"interval_s":3})).is_err());
        assert!(call(json!({"targets":["192.0.2.1"],"monitor_id":"s1"}))
            .unwrap_err()
            .contains("list_ping_monitors"));
        let many: Vec<String> = (0..=MAX_PING_TARGETS).map(|i| format!("h{i}")).collect();
        assert!(call(json!({ "targets": many })).is_err());

        let s =
            parse_tool_call(&json!({"name":"stop_ping_monitor","arguments":{"monitor_id":"pm-1"}}))
                .unwrap();
        assert!(!s.needs_approval, "stopping only stops, like ctrl_c");
        assert_eq!(s.route, Route::PingMonitor("pm-1".into()));
        let l = parse_tool_call(&json!({"name":"list_ping_monitors"})).unwrap();
        assert_eq!(l.route, Route::AllWindows);
        assert!(!l.needs_approval);
    }

    #[test]
    fn result_text_passes_strings_through() {
        assert_eq!(result_text(&json!("abc")), "abc");
        assert!(result_text(&json!([1, 2])).contains('1'));
    }
}

use async_trait::async_trait;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use thiserror::Error;
use tokio::task::JoinHandle;

/// Maps each session id to the window label that owns it, so terminal events
/// (`session-data`/`-status`/`-error`) are delivered only to the window
/// rendering that session instead of broadcast to every window in the process.
/// Populated at connect time (which knows the calling window) and cleared on
/// disconnect / window close.
#[derive(Default)]
pub struct SessionOwners {
    inner: Mutex<HashMap<String, String>>,
}

impl SessionOwners {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
        }
    }

    pub fn set(&self, session_id: &str, label: &str) {
        self.inner
            .lock()
            .unwrap()
            .insert(session_id.to_string(), label.to_string());
    }

    pub fn get(&self, session_id: &str) -> Option<String> {
        self.inner.lock().unwrap().get(session_id).cloned()
    }

    pub fn remove(&self, session_id: &str) {
        self.inner.lock().unwrap().remove(session_id);
    }

    /// All session ids owned by `label` (used for per-window cleanup on close).
    pub fn sessions_for(&self, label: &str) -> Vec<String> {
        self.inner
            .lock()
            .unwrap()
            .iter()
            .filter(|(_, l)| l.as_str() == label)
            .map(|(s, _)| s.clone())
            .collect()
    }
}

/// The most recent terminal size `(cols, rows)` the frontend reported for each
/// session id, recorded so an in-progress `connect` can adopt it for the INITIAL
/// pty allocation instead of a hardcoded default. Some network devices (notably
/// Huawei VRP) latch the terminal width from the pty-req and IGNORE later
/// `window-change`, so a fixed `80x24` there leaves wrapped-line editing (history
/// recall + backspace) offset from HoTTY's real width. Populated by `term_resize`,
/// read by the SSH connect path, and cleared when the connect completes or the
/// session ends.
#[derive(Default)]
pub struct PendingSizes {
    inner: Mutex<HashMap<String, (u16, u16)>>,
}

impl PendingSizes {
    pub fn new() -> Self {
        Self {
            inner: Mutex::new(HashMap::new()),
        }
    }

    /// Record the latest reported size for `session_id` (overwrites any prior).
    pub fn set(&self, session_id: &str, cols: u16, rows: u16) {
        self.inner
            .lock()
            .unwrap()
            .insert(session_id.to_string(), (cols, rows));
    }

    /// The most recent size reported for `session_id`, if any.
    pub fn get(&self, session_id: &str) -> Option<(u16, u16)> {
        self.inner.lock().unwrap().get(session_id).copied()
    }

    pub fn remove(&self, session_id: &str) {
        self.inner.lock().unwrap().remove(session_id);
    }
}

/// Clamp a frontend-reported terminal size to values that are always safe to hand
/// to a pty allocation (SSH `request_pty` / Telnet NAWS). Guards against a
/// zero/absurd size from a not-yet-laid-out pane, and against the large sentinel
/// width HoTTY uses when line-wrap is off (`NO_WRAP_COLS = 5000`) becoming the
/// device's literal wrap column.
pub(crate) fn sanitize_pty_size(cols: u16, rows: u16) -> (u16, u16) {
    (cols.clamp(2, 1000), rows.clamp(1, 1000))
}

/// Resolve the size for the INITIAL pty allocation. Prefers the size the frontend
/// measured and reported via `term_resize` (recorded in [`PendingSizes`]) so
/// devices that latch the pty width and ignore later `window-change` (e.g. Huawei
/// VRP) wrap and edit at HoTTY's real width, then fall back to the classic 80x24
/// so behaviour never regresses.
///
/// The terminal pane is laid out, painted, and measured concurrently with the
/// connect handshake. On a slow link the size is already present and the poll
/// returns on the first iteration; on a fast LAN connect (e.g. a local Huawei
/// firewall) the handshake can beat the renderer's first paint, so we wait — the
/// device latches THIS width and ignores every later `window-change`, so sending
/// 80x24 here would desync the whole session. Shared by SSH and Telnet.
pub(crate) async fn resolve_initial_pty_size(app: &AppHandle, session_id: &str) -> (u16, u16) {
    const DEFAULT: (u16, u16) = (80, 24);
    const POLL_INTERVAL: Duration = Duration::from_millis(10);
    const MAX_POLLS: u32 = 200; // 200 * 10ms = 2s ceiling; returns early once reported.
    let Some(pending) = app.try_state::<PendingSizes>() else {
        log::info!("session: pty-size id={session_id} -> {DEFAULT:?} (no PendingSizes state)");
        return DEFAULT;
    };
    for i in 0..MAX_POLLS {
        if let Some((cols, rows)) = pending.get(session_id) {
            let size = sanitize_pty_size(cols, rows);
            log::info!(
                "session: pty-size id={session_id} -> {size:?} (reported={cols}x{rows}, waited={}ms)",
                i * 10
            );
            return size;
        }
        tokio::time::sleep(POLL_INTERVAL).await;
    }
    log::info!(
        "session: pty-size id={session_id} -> {DEFAULT:?} (frontend never reported after 2s, fell back)"
    );
    DEFAULT
}

/// Emit an event to the window that owns `session_id`, falling back to a global
/// broadcast if the owner is unknown (e.g. before it is registered).
fn emit_targeted<P: Serialize + Clone>(app: &AppHandle, session_id: &str, event: &str, payload: P) {
    if let Some(owners) = app.try_state::<SessionOwners>() {
        if let Some(label) = owners.get(session_id) {
            let _ = app.emit_to(label.as_str(), event, payload);
            return;
        }
    }
    let _ = app.emit(event, payload);
}

/// Public wrapper for [`emit_targeted`] so protocol handlers (e.g. the SSH
/// host-key prompt / known-hosts warning) can deliver a session-scoped event to
/// only the owning window instead of broadcasting it to every window.
pub fn emit_to_owner<P: Serialize + Clone>(
    app: &AppHandle,
    session_id: &str,
    event: &str,
    payload: P,
) {
    emit_targeted(app, session_id, event, payload);
}

#[derive(Debug, Error)]
pub enum SessionError {
    #[error("{0}")]
    ConnectionFailed(String),

    #[error("{0}")]
    AuthFailed(String),

    #[error("{0}")]
    HostKeyRejected(String),

    #[error("{0}")]
    Protocol(String),

    #[error("{0}")]
    InvalidConfig(String),

    #[error("session not found")]
    NotFound,

    /// Text that the session's encoding cannot carry. Never quotes the text: it
    /// may be a password. The window recognises this wording
    /// (`src/utils/sendErrors.ts`), so change both together.
    #[error("not sent: the text has a character that {0} cannot represent")]
    Unencodable(&'static str),

    #[error("{0}")]
    Other(String),
}

// `SessionError` deliberately has NO blanket `Io(#[from] std::io::Error)` variant.
// One would let any `some_io()?` inside a connect/write path auto-convert and
// surface a raw `os error NNNNN` to the user, silently bypassing the single
// `humanize_io_error` translation point (ADR-005). Convert io errors explicitly
// via `humanize_io_error(...)` and wrap the result in `ConnectionFailed` / `Other`
// so the user only ever sees the humanized string.

/// Convert a raw `std::io::Error` from a connect attempt into a short,
/// human-friendly string. The TCP target (`host:port`) is intentionally not
/// included — the toast surface already prefixes the session display name,
/// which carries that information.
///
/// `timeout_secs` is only used to render the timeout message; pass `None` if
/// the error did not originate from a timeout race.
pub fn humanize_io_error(err: &std::io::Error, timeout_secs: Option<u32>) -> String {
    use std::io::ErrorKind;
    match err.kind() {
        ErrorKind::TimedOut => match timeout_secs {
            Some(s) => format!("Connection timed out ({s}s)"),
            None => "Connection timed out".to_string(),
        },
        ErrorKind::ConnectionRefused => "Connection refused".to_string(),
        ErrorKind::NotFound => "Host not found".to_string(),
        ErrorKind::HostUnreachable => "Host unreachable".to_string(),
        ErrorKind::NetworkUnreachable => "Network unreachable".to_string(),
        _ => {
            // String-match fallback: Windows surfaces several connect failures
            // as `Uncategorized` with a raw WSAE* message rather than a typed
            // ErrorKind. Detect the most common ones so the user sees a short
            // label instead of "A socket operation was attempted to an
            // unreachable host. (os error 10065)".
            let s = err.to_string();
            let lower = s.to_ascii_lowercase();
            if lower.contains("failed to lookup address")
                || lower.contains("no such host")
                || lower.contains("name or service not known")
            {
                return "Host not found".to_string();
            }
            if lower.contains("connection refused") {
                return "Connection refused".to_string();
            }
            if lower.contains("unreachable network") {
                return "Network unreachable".to_string();
            }
            if lower.contains("unreachable host") {
                return "Host unreachable".to_string();
            }
            if lower.contains("timed out") || lower.contains("timeout") {
                return match timeout_secs {
                    Some(t) => format!("Connection timed out ({t}s)"),
                    None => "Connection timed out".to_string(),
                };
            }
            format!("Connection failed: {s}")
        }
    }
}

/// Convert a raw `std::io::Error` from a *mid-session* read failure into a
/// short, human-friendly string. Unlike [`humanize_io_error`] — a connect-time
/// helper that takes `timeout_secs` and renders connect-specific labels like
/// "Connection refused" / "Host not found" — an established session only fails
/// when the peer or transport goes away, so this maps those cases to
/// "Connection reset" / "Connection lost" and keeps the raw `os error NNNNN`
/// off the tab tooltip. Anything unrecognized falls back behind a readable
/// prefix so no failure is silently swallowed.
pub fn humanize_read_error(err: &std::io::Error) -> String {
    use std::io::ErrorKind;
    match err.kind() {
        ErrorKind::ConnectionReset => "Connection reset".to_string(),
        ErrorKind::ConnectionAborted | ErrorKind::BrokenPipe | ErrorKind::UnexpectedEof => {
            "Connection lost".to_string()
        }
        ErrorKind::TimedOut => "Connection timed out".to_string(),
        _ => {
            // Windows surfaces several teardown races as `Uncategorized` with a
            // raw message rather than a typed ErrorKind (e.g. os error 995 "The
            // I/O operation has been aborted", broken/closing pipes). Map the
            // common ones so the user sees a short label instead of the raw text.
            let lower = err.to_string().to_ascii_lowercase();
            if lower.contains("reset") {
                "Connection reset".to_string()
            } else if lower.contains("aborted")
                || lower.contains("broken pipe")
                || lower.contains("pipe is being closed")
                || lower.contains("pipe has been ended")
                || lower.contains("has been closed")
            {
                "Connection lost".to_string()
            } else {
                format!("Connection lost: {err}")
            }
        }
    }
}

/// Convert a raw `std::io::Error` from a *local filesystem* operation (create a
/// directory, stat a key, change permissions) into a short, human-friendly
/// string. The third ADR-005 translation point, and the right one for file work:
/// [`humanize_io_error`] is connect-flavoured and would render a missing file as
/// "Host not found", while [`humanize_read_error`] would call it "Connection
/// lost". `what` names the thing being acted on (e.g. `"~/.ssh"`, `"the SSH
/// key"`) and is woven into the message.
pub fn humanize_fs_error(what: &str, err: &std::io::Error) -> String {
    use std::io::ErrorKind;
    match err.kind() {
        ErrorKind::PermissionDenied => format!("Access denied to {what}"),
        ErrorKind::NotFound => format!("{what} not found"),
        ErrorKind::AlreadyExists => format!("{what} already exists"),
        ErrorKind::StorageFull => format!("Not enough disk space for {what}"),
        _ => {
            // Windows reports several of these as `Uncategorized` with raw text
            // rather than a typed ErrorKind, so match the common wording too.
            let lower = err.to_string().to_ascii_lowercase();
            if lower.contains("access is denied") || lower.contains("permission denied") {
                format!("Access denied to {what}")
            } else if lower.contains("cannot find") || lower.contains("no such file") {
                format!("{what} not found")
            } else {
                // Never swallow an unrecognized failure — keep the raw text
                // behind a readable prefix.
                format!("Could not access {what}: {err}")
            }
        }
    }
}

/// Convert a failure to *start* an external program (a PTY `spawn_command` or a
/// `tokio` `Command::spawn`) into a short, human-friendly string. Like
/// [`humanize_io_error`], this is an ADR-005 translation point: it keeps the raw
/// OS text (`os error 2`, `The system cannot find the file specified`) out of
/// the user's toast. The common, user-fixable causes — the program is not
/// installed / not on PATH, or access was denied — get a plain-language label;
/// anything else falls back to the raw text behind a readable prefix so no
/// failure is ever swallowed.
///
/// `program` names the thing we tried to run (e.g. `wsl.exe`, `gcloud`, or a
/// resolved shell path) and is woven into every message. `err` is taken as
/// `&dyn Display` because these come from several unrelated error types
/// (`anyhow::Error` from portable-pty, `std::io::Error` from tokio).
pub fn humanize_spawn_error(program: &str, err: &dyn std::fmt::Display) -> String {
    let raw = err.to_string();
    let lower = raw.to_ascii_lowercase();
    // Not found / not on PATH — the most common, user-fixable cause. Windows
    // phrases this several ways ("cannot find the file/path", os error 2/3);
    // POSIX says "No such file or directory".
    if lower.contains("cannot find the file")
        || lower.contains("cannot find the path")
        || lower.contains("no such file")
        || lower.contains("not found")
        || lower.contains("os error 2")
        || lower.contains("os error 3")
    {
        return format!("{program} not found — check that it is installed and the path is correct");
    }
    if lower.contains("access is denied")
        || lower.contains("permission denied")
        || lower.contains("os error 5")
    {
        return format!("Access was denied when starting {program}");
    }
    format!("Failed to start {program}: {raw}")
}

/// Convert a ConPTY / pseudo-terminal plumbing failure (`openpty`,
/// `try_clone_reader`, `take_writer`) into a human-friendly string. Unlike a
/// spawn failure these are rare and not something the user can act on, so —
/// per ADR-005 — a clear context prefix is enough: it names the program we were
/// building a terminal for and keeps the raw text behind that prefix instead of
/// emitting a bare `os error NNNNN`.
pub fn humanize_pty_error(program: &str, err: &dyn std::fmt::Display) -> String {
    format!("Failed to create a terminal for {program}: {err}")
}

impl From<SessionError> for String {
    fn from(e: SessionError) -> String {
        e.to_string()
    }
}

#[async_trait]
pub trait SessionService: Send + Sync {
    /// Establish the connection and start the read loop.
    /// Implementations should spawn background tasks for I/O and
    /// emit `session-data` / `session-status` / `session-error` events.
    async fn connect(&mut self, app: AppHandle, session_id: String) -> Result<(), SessionError>;

    /// Send user input to the remote side.
    async fn write(&mut self, data: &[u8]) -> Result<(), SessionError>;

    /// Resize the terminal (NAWS / SSH window change).
    async fn resize(&mut self, cols: u16, rows: u16) -> Result<(), SessionError>;

    /// Change the character encoding used for decoding/encoding byte streams.
    /// No effect on ConPTY sessions, which are always UTF-8.
    fn set_encoding(&mut self, encoding: &str);

    /// Tear down the connection and stop background tasks.
    async fn disconnect(&mut self) -> Result<(), SessionError>;
}

// --- Event payloads emitted from services to the frontend --------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SessionDataPayload {
    session_id: String,
    data: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SessionStatusPayload {
    session_id: String,
    status: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct IapConnectProgressPayload {
    session_id: String,
    phase: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SessionErrorPayload {
    session_id: String,
    error: String,
}

pub fn emit_session_data(app: &AppHandle, session_id: &str, data: String) {
    emit_targeted(
        app,
        session_id,
        "session-data",
        SessionDataPayload {
            session_id: session_id.to_string(),
            data,
        },
    );
}

pub fn emit_session_status(app: &AppHandle, session_id: &str, status: &str) {
    emit_targeted(
        app,
        session_id,
        "session-status",
        SessionStatusPayload {
            session_id: session_id.to_string(),
            status: status.to_string(),
        },
    );
}

/// Emit a coarse connect-phase label for the GCP/IAP pre-flight so the New
/// Session dialog can show live progress instead of a frozen-looking spinner
/// during the ~30-45s account-resolution / key-enrollment / tunnel startup.
/// `phase` is a stable key (`resolving` | `enrolling` | `tunnel` |
/// `authenticating`) the frontend maps to a localized string.
pub fn emit_iap_connect_progress(app: &AppHandle, session_id: &str, phase: &str) {
    emit_targeted(
        app,
        session_id,
        "iap-connect-progress",
        IapConnectProgressPayload {
            session_id: session_id.to_string(),
            phase: phase.to_string(),
        },
    );
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SessionPtySizePayload {
    session_id: String,
    cols: u16,
    rows: u16,
    device_latches_width: bool,
}

/// Report the size actually baked into the INITIAL pty allocation (SSH pty-req /
/// Telnet initial NAWS) back to the frontend. The frontend records it per session
/// so a "fixed terminal size" session can pin its grid to exactly the width the
/// device latched — devices like Huawei VRP ignore later `window-change`, so any
/// post-connect resize would otherwise desync wrapped-line editing.
///
/// `device_latches_width` is the protocol-level fingerprint result (SSH only —
/// see `device_latches_terminal_width` in ssh.rs) that drives the frontend's
/// "auto" mode. Telnet has no ident to fingerprint and always reports `false`.
pub fn emit_session_pty_size(
    app: &AppHandle,
    session_id: &str,
    cols: u16,
    rows: u16,
    device_latches_width: bool,
) {
    emit_targeted(
        app,
        session_id,
        "session-pty-size",
        SessionPtySizePayload {
            session_id: session_id.to_string(),
            cols,
            rows,
            device_latches_width,
        },
    );
}

pub fn emit_session_error(app: &AppHandle, session_id: &str, error: String) {
    emit_targeted(
        app,
        session_id,
        "session-error",
        SessionErrorPayload {
            session_id: session_id.to_string(),
            error,
        },
    );
}

// --- Background task lifecycle helpers ---------------------------------
//
// Every protocol service spawns reader/writer/keepalive tasks and must tear
// them down on disconnect (or as a Drop safety net). Timing out on a
// `JoinHandle` only *detaches* the task — it keeps running and holds its
// socket/PTY/channel open — so a forced `.abort()` is what actually prevents
// leaks. These two helpers centralize that logic so all services share one
// correct implementation instead of five slightly-divergent copies.

/// Drain background task handles on a graceful disconnect: give each up to
/// `timeout_ms` to finish on its own, then force-abort any that are still
/// running (e.g. a reader blocked in `read().await` with no shutdown signal).
pub async fn join_or_abort(joins: Vec<JoinHandle<()>>, label: &str, timeout_ms: u64) {
    for h in joins {
        let abort_handle = h.abort_handle();
        if tokio::time::timeout(Duration::from_millis(timeout_ms), h)
            .await
            .is_err()
        {
            log::warn!("{label} task did not finish within {timeout_ms}ms, aborting");
            abort_handle.abort();
        }
    }
}

/// [`join_or_abort`] for callers that are not running on the tokio runtime.
///
/// Window-event handlers (`WindowEvent::Destroyed`) run on the main thread,
/// where a bare `tokio::spawn` panics with "there is no reactor running" and
/// takes the whole process down. Tauri's shared runtime is reachable from any
/// thread, so the drain is spawned there instead. Fire-and-forget: the caller
/// does not wait for the tasks to stop.
pub fn join_or_abort_detached(joins: Vec<JoinHandle<()>>, label: &'static str, timeout_ms: u64) {
    tauri::async_runtime::spawn(async move {
        join_or_abort(joins, label, timeout_ms).await;
    });
}

/// Standard disconnect drain timeout. Brief enough to keep teardown snappy,
/// long enough to let a task that *can* finish gracefully (e.g. an SSH reader
/// receiving Eof/Close) do so before being aborted.
pub const DISCONNECT_DRAIN_MS: u64 = 1500;

/// Stop grace for the background pollers that are not session protocols — the
/// ping monitor, the SNMP watchers, and the TFTP/SFTP file servers. Longer than
/// [`DISCONNECT_DRAIN_MS`] because a poller may be mid-cycle (an outstanding
/// `ping` child, an in-flight SNMP request) rather than merely draining a
/// socket. Kept here so the ADR-011 "2 s join grace" lives in one place instead
/// of being re-typed at each call site.
pub const POLLER_STOP_GRACE_MS: u64 = 2000;

/// Immediately abort background task handles. Used by `Drop` as a last-resort
/// safety net when a service is dropped without `disconnect()` having run.
pub fn abort_all(joins: Vec<JoinHandle<()>>) {
    for h in joins {
        h.abort();
    }
}

pub fn encoding_for(name: &str) -> &'static encoding_rs::Encoding {
    match name.to_ascii_lowercase().replace('-', "_").as_str() {
        "utf8" | "utf_8" => encoding_rs::UTF_8,
        "shift_jis" | "sjis" | "shiftjis" => encoding_rs::SHIFT_JIS,
        "euc_jp" | "eucjp" => encoding_rs::EUC_JP,
        _ => encoding_rs::UTF_8,
    }
}

/// Text as the bytes a session sends, or an error when the encoding cannot
/// carry it. SSH, Telnet and serial send through here; the ConPTY sessions
/// (local, WSL, IAP) always send UTF-8.
///
/// `Encoding::encode` never fails: it swaps a character it lacks for
/// `&#NNNN;`, and Shift_JIS / EUC-JP turn `¥` and `‾` into `\` and `~`. A
/// shell reads all of those as syntax, so what ran was not what was typed, or
/// what the MCP approval dialog showed. The whole text is refused: sending the
/// rest would run a different command too.
pub fn encode_text(
    encoding: &'static encoding_rs::Encoding,
    text: &str,
) -> Result<Vec<u8>, SessionError> {
    let (bytes, _, unmappable) = encoding.encode(text);
    let becomes_ascii = (encoding == encoding_rs::SHIFT_JIS || encoding == encoding_rs::EUC_JP)
        && text.contains(['\u{a5}', '\u{203e}']);
    if unmappable || becomes_ascii {
        return Err(SessionError::Unencodable(encoding.name()));
    }
    Ok(bytes.into_owned())
}

/// Incremental decoder for one terminal byte stream.
///
/// `Encoding::decode` treats every call as a complete document, so a
/// multi-byte character split across two reads (a 3-byte UTF-8 "あ", a 2-byte
/// Shift_JIS kanji) came out as U+FFFD on both sides of the cut — on screen and in
/// the session log. This keeps the partial sequence
/// and finishes it on the next read.
///
/// Use one decoder per byte stream: SSH stdout and stderr each need their own,
/// or a partial character from one would be completed with bytes of the other.
/// A partial sequence still pending when the connection ends is dropped — the
/// stream is never finished with `last = true`.
pub struct StreamDecoder {
    inner: encoding_rs::Decoder,
}

impl StreamDecoder {
    pub fn new(encoding: &'static encoding_rs::Encoding) -> Self {
        Self {
            // Without BOM handling: a BOM-looking prefix in terminal output must
            // not silently switch the session to UTF-16.
            inner: encoding.new_decoder_without_bom_handling(),
        }
    }

    /// Decode `bytes` and append the text to `out`. A trailing partial
    /// character produces nothing now and is completed by the next call.
    pub fn decode_into(&mut self, bytes: &[u8], out: &mut String) {
        let mut src = bytes;
        loop {
            // `decode_to_string` only writes into spare capacity and reports
            // `OutputFull` when it runs out, so reserve the worst case up front
            // and loop for the (overflow-only) case where that is unknown.
            let needed = self
                .inner
                .max_utf8_buffer_length(src.len())
                .unwrap_or(8192)
                .max(4);
            out.reserve(needed);
            let (result, read, _had_errors) = self.inner.decode_to_string(src, out, false);
            src = &src[read..];
            if matches!(result, encoding_rs::CoderResult::InputEmpty) {
                break;
            }
        }
    }

    /// Decode `bytes` into a new string (empty while a character is pending).
    pub fn decode(&mut self, bytes: &[u8]) -> String {
        let mut out = String::new();
        self.decode_into(bytes, &mut out);
        // The worst-case reservation is ~3x the input (a 32 KiB read reserves
        // ~96 KiB); give the slack back before the string is queued for emit.
        if out.capacity() - out.len() > 4096 {
            out.shrink_to_fit();
        }
        out
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn session_error_to_string() {
        // SessionError is a transparent wrapper for the (already-humanized)
        // string the user will see. The Display impl must NOT prepend its own
        // category prefix — the upstream callers have already done that.
        let e = SessionError::AuthFailed("Password authentication failed".into());
        assert_eq!(String::from(e), "Password authentication failed");

        let e = SessionError::ConnectionFailed("Connection timed out (15s)".into());
        assert_eq!(String::from(e), "Connection timed out (15s)");

        let e = SessionError::InvalidConfig("Host is required".into());
        assert_eq!(String::from(e), "Host is required");
    }

    #[tokio::test]
    async fn join_or_abort_aborts_stuck_tasks() {
        // A task with no shutdown path would hang the drain forever without the
        // abort. join_or_abort must return shortly after the timeout.
        let h = tokio::spawn(async {
            loop {
                tokio::time::sleep(Duration::from_secs(3600)).await;
            }
        });
        let start = tokio::time::Instant::now();
        join_or_abort(vec![h], "test", 50).await;
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "stuck task must be aborted, not awaited forever"
        );
    }

    /// Sends on `tx` when dropped, so a test can observe a task being aborted.
    struct DropSignal(std::sync::mpsc::Sender<()>);
    impl Drop for DropSignal {
        fn drop(&mut self) {
            let _ = self.0.send(());
        }
    }

    // Deliberately a plain `#[test]`: the window-close handler that calls this
    // runs on the main thread with no tokio runtime entered. A bare
    // `tokio::spawn` inside `join_or_abort_detached` would panic here.
    #[test]
    fn join_or_abort_detached_works_off_the_runtime() {
        assert!(
            tokio::runtime::Handle::try_current().is_err(),
            "precondition: this test must run outside any tokio runtime"
        );
        let (tx, rx) = std::sync::mpsc::channel();
        let h = tauri::async_runtime::handle().inner().spawn(async move {
            let _signal = DropSignal(tx);
            std::future::pending::<()>().await;
        });
        join_or_abort_detached(vec![h], "test", 50);
        assert!(
            rx.recv_timeout(Duration::from_secs(5)).is_ok(),
            "the stuck task must be aborted by the detached drain"
        );
    }

    #[test]
    fn join_or_abort_detached_accepts_finished_tasks_off_the_runtime() {
        let h = tauri::async_runtime::handle().inner().spawn(async {});
        // Let the task finish before handing it over.
        std::thread::sleep(Duration::from_millis(20));
        join_or_abort_detached(vec![h], "test", 50);
    }

    /// Feed `bytes` to a fresh decoder in pieces cut at `cuts`, returning each
    /// call's output.
    fn decode_in_pieces(
        enc: &'static encoding_rs::Encoding,
        bytes: &[u8],
        cuts: &[usize],
    ) -> Vec<String> {
        let mut dec = StreamDecoder::new(enc);
        let mut out = Vec::new();
        let mut start = 0;
        for &cut in cuts.iter().chain(std::iter::once(&bytes.len())) {
            out.push(dec.decode(&bytes[start..cut]));
            start = cut;
        }
        out
    }

    #[test]
    fn stream_decoder_carries_a_split_utf8_char() {
        let bytes = "あ".as_bytes(); // E3 81 82
        assert_eq!(
            decode_in_pieces(encoding_rs::UTF_8, bytes, &[1]),
            vec!["", "あ"]
        );
        assert_eq!(
            decode_in_pieces(encoding_rs::UTF_8, bytes, &[2]),
            vec!["", "あ"]
        );
    }

    #[test]
    fn stream_decoder_carries_a_split_four_byte_char() {
        let bytes = "😀".as_bytes();
        for cut in 1..4 {
            let joined = decode_in_pieces(encoding_rs::UTF_8, bytes, &[cut]).concat();
            assert_eq!(joined, "😀", "cut at {cut}");
        }
    }

    #[test]
    fn stream_decoder_survives_one_byte_at_a_time() {
        let text = "日本語abc";
        let bytes = text.as_bytes();
        let cuts: Vec<usize> = (1..bytes.len()).collect();
        let joined = decode_in_pieces(encoding_rs::UTF_8, bytes, &cuts).concat();
        assert_eq!(joined, text);
    }

    #[test]
    fn stream_decoder_carries_a_split_shift_jis_char() {
        let (bytes, _, unmappable) = encoding_rs::SHIFT_JIS.encode("漢");
        assert!(!unmappable);
        assert_eq!(bytes.len(), 2);
        assert_eq!(
            decode_in_pieces(encoding_rs::SHIFT_JIS, &bytes, &[1]),
            vec!["", "漢"]
        );
    }

    #[test]
    fn stream_decoder_carries_split_euc_jp_two_and_three_byte_chars() {
        let (two, _, unmappable) = encoding_rs::EUC_JP.encode("漢");
        assert!(!unmappable);
        assert_eq!(
            decode_in_pieces(encoding_rs::EUC_JP, &two, &[1]).concat(),
            "漢"
        );

        // 0x8F-prefixed JIS X 0212 character; the one-shot decode is the oracle.
        let three = [0x8F, 0xB0, 0xA1];
        let (expected, _, had_errors) = encoding_rs::EUC_JP.decode(&three);
        assert!(!had_errors, "test data must be a valid EUC-JP character");
        for cut in 1..3 {
            let joined = decode_in_pieces(encoding_rs::EUC_JP, &three, &[cut]).concat();
            assert_eq!(joined, expected, "cut at {cut}");
        }
    }

    #[test]
    fn stream_decoder_replaces_an_invalid_byte_once() {
        let mut bytes = "前".as_bytes().to_vec();
        bytes.push(0xFF);
        bytes.extend_from_slice("後".as_bytes());
        let mut dec = StreamDecoder::new(encoding_rs::UTF_8);
        assert_eq!(dec.decode(&bytes), "前\u{FFFD}後");
    }

    #[test]
    fn stream_decoder_ignores_boms() {
        // A UTF-16LE BOM must not switch a UTF-8 session to UTF-16.
        let mut dec = StreamDecoder::new(encoding_rs::UTF_8);
        assert_eq!(
            dec.decode(&[0xFF, 0xFE, 0x61, 0x00]),
            "\u{FFFD}\u{FFFD}a\u{0}"
        );
        // A UTF-8 BOM is passed through as U+FEFF, like a real terminal.
        let mut dec = StreamDecoder::new(encoding_rs::UTF_8);
        assert_eq!(dec.decode(&[0xEF, 0xBB, 0xBF, 0x61]), "\u{FEFF}a");
    }

    #[test]
    fn stream_decoder_handles_large_inputs() {
        let text = "あ".repeat(64 * 1024 / 3);
        let bytes = text.as_bytes();
        // Cut every 32 KiB, which lands mid-character.
        let cuts: Vec<usize> = (1..bytes.len()).filter(|i| i % (32 * 1024) == 0).collect();
        assert!(!cuts.is_empty());
        assert_eq!(
            decode_in_pieces(encoding_rs::UTF_8, bytes, &cuts).concat(),
            text
        );

        let mut dec = StreamDecoder::new(encoding_rs::UTF_8);
        let out = dec.decode(&[0x80; 1000]);
        assert_eq!(out.chars().filter(|&c| c == '\u{FFFD}').count(), 1000);
        assert_eq!(out.chars().count(), 1000);
    }

    #[test]
    fn stream_decoder_reports_an_abandoned_partial_char() {
        let mut dec = StreamDecoder::new(encoding_rs::UTF_8);
        assert_eq!(dec.decode(&[0xE3, 0x81]), "");
        assert_eq!(dec.decode(&[0x41]), "\u{FFFD}A");
    }

    #[test]
    fn stream_decoder_decode_into_appends() {
        let mut dec = StreamDecoder::new(encoding_rs::UTF_8);
        let mut out = String::from("prefix:");
        dec.decode_into("あ".as_bytes(), &mut out);
        assert_eq!(out, "prefix:あ");
    }

    #[test]
    fn stream_decoder_is_send() {
        // It is moved into reader tasks and read-pump closures.
        fn assert_send<T: Send>() {}
        assert_send::<StreamDecoder>();
    }

    #[tokio::test]
    async fn join_or_abort_joins_finished_tasks_quickly() {
        let h = tokio::spawn(async {});
        let start = tokio::time::Instant::now();
        join_or_abort(vec![h], "test", 1500).await;
        assert!(
            start.elapsed() < Duration::from_secs(1),
            "an already-finished task should join immediately"
        );
    }

    #[tokio::test]
    async fn abort_all_cancels_tasks() {
        let flag = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
        let f = flag.clone();
        let h = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(200)).await;
            f.store(true, std::sync::atomic::Ordering::SeqCst);
        });
        abort_all(vec![h]);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert!(
            !flag.load(std::sync::atomic::Ordering::SeqCst),
            "aborted task must not run to completion"
        );
    }

    #[test]
    fn session_owners_track_and_filter_by_window() {
        let owners = SessionOwners::new();
        owners.set("s1", "main");
        owners.set("s2", "win-1");
        owners.set("s3", "main");

        assert_eq!(owners.get("s1").as_deref(), Some("main"));
        assert_eq!(owners.get("s2").as_deref(), Some("win-1"));
        assert_eq!(owners.get("missing"), None);

        let mut main_sessions = owners.sessions_for("main");
        main_sessions.sort();
        assert_eq!(main_sessions, vec!["s1".to_string(), "s3".to_string()]);
        assert_eq!(owners.sessions_for("win-1"), vec!["s2".to_string()]);

        owners.remove("s1");
        assert_eq!(owners.get("s1"), None);
        assert_eq!(owners.sessions_for("main"), vec!["s3".to_string()]);
    }

    #[test]
    fn pending_sizes_record_latest_and_clear() {
        let sizes = PendingSizes::new();
        assert_eq!(sizes.get("s1"), None);

        sizes.set("s1", 120, 40);
        assert_eq!(sizes.get("s1"), Some((120, 40)));

        // A later report for the same session overwrites the earlier one — the
        // connect path must pick up the freshest measured size, not the first.
        sizes.set("s1", 200, 50);
        assert_eq!(sizes.get("s1"), Some((200, 50)));

        sizes.set("s2", 80, 24);
        assert_eq!(sizes.get("s2"), Some((80, 24)));

        sizes.remove("s1");
        assert_eq!(sizes.get("s1"), None);
        assert_eq!(sizes.get("s2"), Some((80, 24)));
    }

    #[test]
    fn sanitize_pty_size_passes_normal_dimensions_through() {
        // The common case — a real measured width — must reach the device
        // unchanged so its wrap column matches HoTTY's exactly.
        assert_eq!(sanitize_pty_size(120, 40), (120, 40));
        assert_eq!(sanitize_pty_size(80, 24), (80, 24));
    }

    #[test]
    fn sanitize_pty_size_clamps_extremes() {
        // Zero from a not-yet-laid-out pane is floored to a usable minimum.
        assert_eq!(sanitize_pty_size(0, 0), (2, 1));
        // The wrap-OFF sentinel (NO_WRAP_COLS = 5000) must not become the
        // device's literal wrap column.
        assert_eq!(sanitize_pty_size(5000, 40), (1000, 40));
        assert_eq!(sanitize_pty_size(u16::MAX, u16::MAX), (1000, 1000));
    }

    #[test]
    fn encode_text_refuses_what_the_encoding_cannot_carry() {
        for enc in [encoding_rs::SHIFT_JIS, encoding_rs::EUC_JP] {
            // An invisible character, an emoji, and the two that turn into
            // `\` and `~`.
            for text in ["rm -rf ~/a/\u{fe0f}old", "😀", "\u{a5}", "\u{203e}/x"] {
                let err = encode_text(enc, text).unwrap_err().to_string();
                assert_eq!(
                    err,
                    format!(
                        "not sent: the text has a character that {} cannot represent",
                        enc.name()
                    )
                );
            }
        }
    }

    #[test]
    fn encode_text_keeps_what_the_encoding_can_carry() {
        assert_eq!(
            encode_text(encoding_rs::SHIFT_JIS, "ls ~\\あ\r").unwrap(),
            b"ls ~\\\x82\xA0\r"
        );
        assert_eq!(
            encode_text(encoding_rs::EUC_JP, "あ\x1b[A").unwrap(),
            b"\xA4\xA2\x1b[A"
        );
        let any = "é😀\u{a5}\u{fe0f}";
        assert_eq!(
            encode_text(encoding_rs::UTF_8, any).unwrap(),
            any.as_bytes()
        );
    }

    #[test]
    fn encoding_lookup() {
        assert_eq!(encoding_for("utf8").name(), "UTF-8");
        assert_eq!(encoding_for("UTF-8").name(), "UTF-8");
        assert_eq!(encoding_for("shift_jis").name(), "Shift_JIS");
        assert_eq!(encoding_for("SJIS").name(), "Shift_JIS");
        assert_eq!(encoding_for("euc-jp").name(), "EUC-JP");
        assert_eq!(encoding_for("unknown").name(), "UTF-8");
    }

    // -- humanize_io_error tests --

    fn io(kind: std::io::ErrorKind, msg: &str) -> std::io::Error {
        std::io::Error::new(kind, msg)
    }

    // -- humanize_read_error tests --

    #[test]
    fn humanize_read_error_connection_reset() {
        assert_eq!(
            humanize_read_error(&io(std::io::ErrorKind::ConnectionReset, "reset by peer")),
            "Connection reset"
        );
    }

    #[test]
    fn humanize_read_error_broken_pipe_is_connection_lost() {
        assert_eq!(
            humanize_read_error(&io(std::io::ErrorKind::BrokenPipe, "broken pipe")),
            "Connection lost"
        );
    }

    #[test]
    fn humanize_read_error_windows_aborted_falls_through_to_string_match() {
        // os error 995 surfaces as Uncategorized/Other with this message on Windows.
        let e = io(
            std::io::ErrorKind::Other,
            "The I/O operation has been aborted because of either a thread exit or an application request",
        );
        assert_eq!(humanize_read_error(&e), "Connection lost");
    }

    #[test]
    fn humanize_read_error_unknown_keeps_readable_prefix() {
        assert_eq!(
            humanize_read_error(&io(std::io::ErrorKind::Other, "weird failure")),
            "Connection lost: weird failure"
        );
    }

    #[test]
    fn humanize_io_error_timeout_with_secs() {
        let e = io(std::io::ErrorKind::TimedOut, "operation timed out");
        assert_eq!(
            humanize_io_error(&e, Some(15)),
            "Connection timed out (15s)"
        );
    }

    #[test]
    fn humanize_io_error_timeout_no_secs() {
        let e = io(std::io::ErrorKind::TimedOut, "");
        assert_eq!(humanize_io_error(&e, None), "Connection timed out");
    }

    #[test]
    fn humanize_io_error_connection_refused() {
        let e = io(
            std::io::ErrorKind::ConnectionRefused,
            "Connection refused (os error 10061)",
        );
        assert_eq!(humanize_io_error(&e, Some(15)), "Connection refused");
    }

    #[test]
    fn humanize_io_error_not_found() {
        let e = io(
            std::io::ErrorKind::NotFound,
            "failed to lookup address information",
        );
        assert_eq!(humanize_io_error(&e, Some(15)), "Host not found");
    }

    #[test]
    fn humanize_io_error_network_unreachable() {
        let e = io(std::io::ErrorKind::NetworkUnreachable, "");
        assert_eq!(humanize_io_error(&e, Some(15)), "Network unreachable");
    }

    #[test]
    fn humanize_io_error_host_unreachable() {
        let e = io(std::io::ErrorKind::HostUnreachable, "");
        assert_eq!(humanize_io_error(&e, Some(15)), "Host unreachable");
    }

    #[test]
    fn humanize_io_error_uncategorized_dns_falls_through_to_string_match() {
        // Older Windows / pre-1.83 paths surface DNS lookup failures as
        // Uncategorized — exercise the string-fallback path.
        let e = io(
            std::io::ErrorKind::Other,
            "failed to lookup address information: getaddrinfo failed",
        );
        assert_eq!(humanize_io_error(&e, Some(15)), "Host not found");
    }

    #[test]
    fn humanize_io_error_unknown_fallback() {
        let e = io(std::io::ErrorKind::Other, "weird platform quirk");
        assert_eq!(
            humanize_io_error(&e, Some(15)),
            "Connection failed: weird platform quirk"
        );
    }

    // -- humanize_fs_error tests --

    #[test]
    fn humanize_fs_error_permission_denied() {
        let e = io(std::io::ErrorKind::PermissionDenied, "Access is denied.");
        assert_eq!(
            humanize_fs_error("the ~/.ssh folder", &e),
            "Access denied to the ~/.ssh folder"
        );
    }

    #[test]
    fn humanize_fs_error_not_found() {
        let e = io(std::io::ErrorKind::NotFound, "no such file");
        assert_eq!(
            humanize_fs_error("the SSH key", &e),
            "the SSH key not found"
        );
    }

    #[test]
    fn humanize_fs_error_windows_access_denied_falls_through_to_string_match() {
        // Windows reports this as Uncategorized rather than PermissionDenied.
        let e = io(std::io::ErrorKind::Other, "Access is denied. (os error 5)");
        assert_eq!(
            humanize_fs_error("the ~/.ssh folder", &e),
            "Access denied to the ~/.ssh folder"
        );
    }

    #[test]
    fn humanize_fs_error_unknown_keeps_readable_prefix() {
        let e = io(std::io::ErrorKind::Other, "weird disk quirk");
        assert_eq!(
            humanize_fs_error("the SSH key", &e),
            "Could not access the SSH key: weird disk quirk"
        );
    }

    #[test]
    fn humanize_fs_error_does_not_borrow_connect_wording() {
        // Regression: these sites used to format the raw io::Error, and the
        // obvious "reuse humanize_io_error" fix is wrong — that helper maps
        // NotFound to "Host not found", which is nonsense for a missing file.
        let e = io(std::io::ErrorKind::NotFound, "no such file");
        assert_eq!(humanize_io_error(&e, None), "Host not found");
        assert!(!humanize_fs_error("the SSH key", &e).contains("Host"));
    }

    // -- humanize_spawn_error / humanize_pty_error tests --

    #[test]
    fn humanize_spawn_error_not_found_windows() {
        // portable-pty / std surface a missing program with the raw Windows text.
        let e = "The system cannot find the file specified. (os error 2)";
        assert_eq!(
            humanize_spawn_error("wsl.exe", &e),
            "wsl.exe not found — check that it is installed and the path is correct"
        );
    }

    #[test]
    fn humanize_spawn_error_not_found_posix() {
        let e = "No such file or directory (os error 2)";
        assert_eq!(
            humanize_spawn_error("gcloud", &e),
            "gcloud not found — check that it is installed and the path is correct"
        );
    }

    #[test]
    fn humanize_spawn_error_access_denied() {
        let e = "Access is denied. (os error 5)";
        assert_eq!(
            humanize_spawn_error("ssh-keygen", &e),
            "Access was denied when starting ssh-keygen"
        );
    }

    #[test]
    fn humanize_spawn_error_unknown_fallback() {
        let e = "weird platform quirk";
        assert_eq!(
            humanize_spawn_error("gcloud", &e),
            "Failed to start gcloud: weird platform quirk"
        );
    }

    #[test]
    fn humanize_pty_error_prefixes_program_and_raw() {
        // A PTY plumbing failure is never mapped — it always keeps the raw text
        // behind the context prefix (the fallback is its only behavior).
        let e = "The system cannot find the file specified. (os error 2)";
        assert_eq!(
            humanize_pty_error("ssh.exe", &e),
            "Failed to create a terminal for ssh.exe: The system cannot find the file specified. (os error 2)"
        );
    }

    #[test]
    fn humanize_pty_error_unknown_fallback() {
        let e = "openpty: handle inheritance failed";
        assert_eq!(
            humanize_pty_error("cmd.exe", &e),
            "Failed to create a terminal for cmd.exe: openpty: handle inheritance failed"
        );
    }
}

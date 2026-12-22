use async_trait::async_trait;
use futures::FutureExt;
use serde::Deserialize;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use super::net_validation::validate_host;

use super::jumpbox::{establish_tunnel, JumpboxConfig, JumpboxHandler};
use super::read_pump::MAX_COALESCE_BYTES;
use super::session_service::{
    abort_all, emit_session_data, emit_session_error, emit_session_pty_size, emit_session_status,
    encode_text, encoding_for, humanize_io_error, humanize_read_error, join_or_abort,
    resolve_initial_pty_size, SessionError, SessionService, StreamDecoder, DISCONNECT_DRAIN_MS,
};

// --- Telnet protocol constants -----------------------------------------

const IAC: u8 = 0xFF;
const DONT: u8 = 0xFE;
const DO: u8 = 0xFD;
const WONT: u8 = 0xFC;
const WILL: u8 = 0xFB;
const SB: u8 = 0xFA;
const SE: u8 = 0xF0;
const NOP: u8 = 0xF1;

// Telnet options
const OPT_ECHO: u8 = 0x01;
const OPT_SGA: u8 = 0x03; // suppress-go-ahead
const OPT_TTYPE: u8 = 0x18;
const NAWS: u8 = 0x1F;

// --- Config -----------------------------------------------------------

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct TelnetConfig {
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default = "default_encoding")]
    pub encoding: String,
    #[serde(default)]
    pub keepalive_interval_secs: u32,
    #[serde(default = "default_connect_timeout_secs")]
    pub connect_timeout_secs: u32,
    #[serde(default)]
    pub jumpbox: Option<JumpboxConfig>,
}

impl std::fmt::Debug for TelnetConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("TelnetConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("encoding", &self.encoding)
            .field("keepalive_interval_secs", &self.keepalive_interval_secs)
            .field("connect_timeout_secs", &self.connect_timeout_secs)
            .field("jumpbox", &self.jumpbox)
            .finish()
    }
}

fn default_encoding() -> String {
    "utf8".to_string()
}

fn default_connect_timeout_secs() -> u32 {
    5
}

impl TelnetConfig {
    pub fn validate(&self) -> Result<(), SessionError> {
        validate_host(&self.host).map_err(SessionError::InvalidConfig)?;
        if self.port == 0 {
            return Err(SessionError::InvalidConfig("Port must be 1-65535".into()));
        }
        Ok(())
    }
}

// --- Login state machine ----------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum LoginState {
    WaitingForUsername,
    WaitingForPassword,
    Done,
}

// --- IAC stripper ------------------------------------------------------

/// Process a raw telnet byte stream. Returns `(clean_data, response)` where
/// `clean_data` has all IAC sequences removed and `response` contains the
/// bytes the client should send back to the server to acknowledge the
/// negotiation. Without sending `response`, many telnet servers will block
/// waiting on option negotiation and never send the login prompt.
///
/// Negotiation policy:
/// - We WILL: NAWS, SGA
/// - We DO:   ECHO (server-side echo), SGA
/// - Everything else is declined (WONT / DONT).
///
/// Also returns how many bytes it consumed. A command cut off by the end of
/// `data` is left unconsumed (the count stops at its IAC), so the caller can
/// retry it once the rest has arrived.
fn process_iac_partial(data: &[u8], naws: (u16, u16)) -> (Vec<u8>, Vec<u8>, usize) {
    let mut out = Vec::with_capacity(data.len());
    let mut resp: Vec<u8> = Vec::new();
    let mut i = 0;
    while i < data.len() {
        let b = data[i];
        if b != IAC {
            out.push(b);
            i += 1;
            continue;
        }
        if i + 1 >= data.len() {
            // Trailing IAC: its command byte is still on the way.
            return (out, resp, i);
        }
        let cmd = data[i + 1];
        match cmd {
            IAC => {
                // Escaped 0xFF
                out.push(IAC);
                i += 2;
            }
            SB => {
                // Consume until IAC SE
                let mut j = i + 2;
                while j + 1 < data.len() {
                    if data[j] == IAC && data[j + 1] == SE {
                        break;
                    }
                    // An escaped 0xFF inside the body is `IAC IAC`: step over the
                    // pair, or its second byte would pair with a following 0xF0.
                    j += if data[j] == IAC && data[j + 1] == IAC {
                        2
                    } else {
                        1
                    };
                }
                if j + 1 < data.len() {
                    // Parse the subnegotiation body data[i+2..j].
                    let sb_body = &data[i + 2..j];
                    if let Some(&opt) = sb_body.first() {
                        // IAC SB TTYPE SEND IAC SE  → respond with IS "XTERM-256COLOR"
                        if opt == OPT_TTYPE && sb_body.get(1) == Some(&1) {
                            resp.extend_from_slice(&[IAC, SB, OPT_TTYPE, 0]);
                            resp.extend_from_slice(b"XTERM-256COLOR");
                            resp.extend_from_slice(&[IAC, SE]);
                        }
                    }
                    i = j + 2;
                } else {
                    // No IAC SE yet: the subnegotiation continues in a later read.
                    return (out, resp, i);
                }
            }
            WILL => {
                if i + 2 >= data.len() {
                    return (out, resp, i);
                }
                let opt = data[i + 2];
                // Accept server's WILL for options we want it to do.
                let accept = matches!(opt, OPT_ECHO | OPT_SGA);
                resp.extend_from_slice(&[IAC, if accept { DO } else { DONT }, opt]);
                i += 3;
            }
            WONT => {
                if i + 2 >= data.len() {
                    return (out, resp, i);
                }
                let opt = data[i + 2];
                resp.extend_from_slice(&[IAC, DONT, opt]);
                i += 3;
            }
            DO => {
                if i + 2 >= data.len() {
                    return (out, resp, i);
                }
                let opt = data[i + 2];
                // Server asks us to enable option. Accept NAWS, SGA, TTYPE; decline others.
                let accept = matches!(opt, NAWS | OPT_SGA | OPT_TTYPE);
                resp.extend_from_slice(&[IAC, if accept { WILL } else { WONT }, opt]);
                i += 3;
                // If the server asks for NAWS, also send the current size immediately.
                if accept && opt == NAWS {
                    resp.extend_from_slice(&naws_frame(naws.0, naws.1));
                }
            }
            DONT => {
                if i + 2 >= data.len() {
                    return (out, resp, i);
                }
                let opt = data[i + 2];
                resp.extend_from_slice(&[IAC, WONT, opt]);
                i += 3;
            }
            _ => {
                // Two-byte command; skip.
                i += 2;
            }
        }
    }
    (out, resp, data.len())
}

/// Longest unfinished command carried between reads. A subnegotiation that
/// never ends must not grow the buffer forever; past this it is dropped.
const MAX_IAC_CARRY: usize = 4096;

/// Stream-side IAC parser: a command split across two reads is carried over
/// to the next one instead of being dropped (and its tail shown as text).
#[derive(Default)]
struct IacParser {
    carry: Vec<u8>,
}

impl IacParser {
    fn feed(&mut self, data: &[u8], naws: (u16, u16)) -> (Vec<u8>, Vec<u8>) {
        if self.carry.is_empty() {
            let (out, resp, consumed) = process_iac_partial(data, naws);
            self.carry.extend_from_slice(&data[consumed..]);
            self.cap_carry();
            return (out, resp);
        }
        self.carry.extend_from_slice(data);
        let (out, resp, consumed) = process_iac_partial(&self.carry, naws);
        self.carry.drain(..consumed);
        self.cap_carry();
        (out, resp)
    }

    fn cap_carry(&mut self) {
        if self.carry.len() > MAX_IAC_CARRY {
            log::warn!(
                "telnet: dropping {} bytes of an unterminated IAC sequence",
                self.carry.len()
            );
            self.carry.clear();
        }
    }
}

// --- Outgoing text ----------------------------------------------------

/// Text as it goes on the wire: encoded to the session's encoding, with every
/// 0xFF doubled (telnet IAC escaping). Typed input and the auto-login both go
/// through here, so a login that works when typed also works automatically.
fn encode_for_wire(
    encoding: &'static encoding_rs::Encoding,
    text: &str,
) -> Result<Vec<u8>, SessionError> {
    let bytes = encode_text(encoding, text)?;
    if !bytes.contains(&IAC) {
        return Ok(bytes);
    }
    let mut escaped = Vec::with_capacity(bytes.len() + 4);
    for b in bytes {
        escaped.push(b);
        if b == IAC {
            escaped.push(IAC);
        }
    }
    Ok(escaped)
}

/// The auto-login's two lines (username, password) as wire bytes. Both or
/// neither: a username sent alone would leave the login half done.
fn login_lines(
    encoding: &'static encoding_rs::Encoding,
    username: &str,
    password: &str,
) -> Result<(Vec<u8>, Vec<u8>), SessionError> {
    Ok((
        encode_for_wire(encoding, &format!("{username}\r\n"))?,
        encode_for_wire(encoding, &format!("{password}\r\n"))?,
    ))
}

// --- Login prompt detection -------------------------------------------

fn is_username_prompt(tail: &str) -> bool {
    // "login:" or "username:" (case-insensitive), optionally with trailing space.
    let t = tail.to_ascii_lowercase();
    let t = t.trim_end();
    t.ends_with("login:")
        || t.ends_with("username:")
        || t.ends_with("login :")
        || t.ends_with("username :")
}

fn is_password_prompt(tail: &str) -> bool {
    let t = tail.to_ascii_lowercase();
    let t = t.trim_end();
    t.ends_with("password:") || t.ends_with("password :")
}

// --- Service -----------------------------------------------------------

pub struct TelnetSession {
    config: TelnetConfig,
    encoding: &'static encoding_rs::Encoding,
    /// Kept alive for the lifetime of the session when tunneling via a
    /// jumpbox; dropping this closes the underlying SSH bastion connection.
    jumpbox_handle: Option<Arc<russh::client::Handle<JumpboxHandler>>>,
    writer_tx: Option<mpsc::Sender<WriterCmd>>,
    join: Vec<JoinHandle<()>>,
    login_done: Arc<Mutex<bool>>,
    /// Fired by `disconnect()` (and on drop). Stops the reader and keepalive
    /// tasks, and a jumpbox handshake waiting on the bastion's host-key prompt.
    cancel: CancellationToken,
}

enum WriterCmd {
    Bytes(Vec<u8>),
    Resize(u16, u16),
    Close,
}

impl TelnetSession {
    pub fn new(config: TelnetConfig) -> Self {
        let encoding = encoding_for(&config.encoding);
        Self {
            config,
            encoding,
            jumpbox_handle: None,
            writer_tx: None,
            join: Vec::new(),
            login_done: Arc::new(Mutex::new(false)),
            cancel: CancellationToken::new(),
        }
    }
}

fn naws_frame(cols: u16, rows: u16) -> Vec<u8> {
    let mut frame = vec![IAC, SB, NAWS];
    // RFC 1073 / RFC 854: a 255 byte inside a subnegotiation is sent twice, or
    // the receiver reads it as IAC and the frame falls apart (255 columns, or
    // any width whose low byte is 0xFF).
    for b in [
        (cols >> 8) as u8,
        (cols & 0xFF) as u8,
        (rows >> 8) as u8,
        (rows & 0xFF) as u8,
    ] {
        frame.push(b);
        if b == IAC {
            frame.push(IAC);
        }
    }
    frame.extend_from_slice(&[IAC, SE]);
    frame
}

#[async_trait]
impl SessionService for TelnetSession {
    async fn connect(&mut self, app: AppHandle, session_id: String) -> Result<(), SessionError> {
        self.config.validate()?;

        let (read_half, write_half): (
            Box<dyn tokio::io::AsyncRead + Unpin + Send>,
            Box<dyn tokio::io::AsyncWrite + Unpin + Send>,
        ) = if let Some(jumpbox_cfg) = self.config.jumpbox.take() {
            log::info!(
                "telnet: tunneling through jumpbox {}:{} to {}:{} (session {session_id})",
                jumpbox_cfg.host,
                jumpbox_cfg.port,
                self.config.host,
                self.config.port
            );
            let tunnel = establish_tunnel(
                app.clone(),
                &session_id,
                jumpbox_cfg,
                &self.config.host,
                self.config.port,
                self.config.connect_timeout_secs,
                self.cancel.clone(),
            )
            .await?;
            let (jumpbox_handle, stream) = tunnel.into_stream();
            self.jumpbox_handle = Some(jumpbox_handle);
            let (r, w) = tokio::io::split(stream);
            (Box::new(r), Box::new(w))
        } else {
            let addr = format!("{}:{}", self.config.host, self.config.port);
            let timeout = Duration::from_secs(self.config.connect_timeout_secs.max(1) as u64);
            log::info!(
                "telnet: connecting to {addr} (session {session_id}, timeout {}s)",
                self.config.connect_timeout_secs
            );
            let timeout_secs = self.config.connect_timeout_secs;
            let stream = tokio::time::timeout(timeout, TcpStream::connect(&addr))
                .await
                .map_err(|_| {
                    log::error!(
                        "telnet: TcpStream::connect({addr}) timed out after {timeout_secs}s"
                    );
                    SessionError::ConnectionFailed(format!(
                        "Connection timed out ({timeout_secs}s)"
                    ))
                })?
                .map_err(|e| {
                    log::error!("telnet: TcpStream::connect({addr}) failed: {e}");
                    SessionError::ConnectionFailed(humanize_io_error(&e, Some(timeout_secs)))
                })?;
            log::info!("telnet: TCP connected to {addr}");
            let (r, w) = stream.into_split();
            (Box::new(r), Box::new(w))
        };

        // Enable TCP keepalive via socket2 (best-effort; portable-pty is unused here).
        // Rust's tokio TcpStream does not expose set_keepalive directly, so we leave the
        // OS defaults and rely on the application-level IAC NOP instead.

        let write_half = Arc::new(Mutex::new(write_half));

        let (tx, mut rx) = mpsc::channel::<WriterCmd>(64);
        self.writer_tx = Some(tx.clone());

        // Resolve the size the frontend measured (recorded in PendingSizes while
        // the pane painted during 'connecting') so the initial NAWS matches
        // HoTTY's real width, and report it so a fixed-size session can pin its
        // grid to exactly this width.
        let (naws_cols, naws_rows) = resolve_initial_pty_size(&app, &session_id).await;

        // `false`: Telnet has no protocol-level ident to fingerprint, so the
        // frontend's "auto" fixed-width detection can't apply here — a telnet host
        // that latches its width must be set via the global/per-connection setting.
        emit_session_pty_size(&app, &session_id, naws_cols, naws_rows, false);
        emit_session_status(&app, &session_id, "connected");

        // Send initial NAWS
        {
            let mut w = write_half.lock().await;
            let _ = w.write_all(&naws_frame(naws_cols, naws_rows)).await;
        }

        // --- Writer task: drains WriterCmd channel ------------------
        let writer_half = write_half.clone();
        let writer_join = tokio::spawn(async move {
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    WriterCmd::Bytes(b) => {
                        let mut w = writer_half.lock().await;
                        if w.write_all(&b).await.is_err() {
                            break;
                        }
                    }
                    WriterCmd::Resize(cols, rows) => {
                        let mut w = writer_half.lock().await;
                        // Treat a failed NAWS write like a failed data write: the
                        // connection is going away, so stop the writer rather than
                        // silently pretending the resize was delivered.
                        if w.write_all(&naws_frame(cols, rows)).await.is_err() {
                            break;
                        }
                    }
                    WriterCmd::Close => break,
                }
            }
        });
        self.join.push(writer_join);

        // --- Keepalive task: periodic IAC NOP ------------------------
        if self.config.keepalive_interval_secs > 0 {
            let interval = Duration::from_secs(self.config.keepalive_interval_secs as u64);
            let ka_writer = write_half.clone();
            let ka_cancel = self.cancel.clone();
            let ka_join = tokio::spawn(async move {
                let mut ticker = tokio::time::interval(interval);
                ticker.tick().await; // skip immediate
                loop {
                    tokio::select! {
                        biased;
                        _ = ka_cancel.cancelled() => break,
                        _ = ticker.tick() => {}
                    }
                    let mut w = ka_writer.lock().await;
                    if w.write_all(&[IAC, NOP]).await.is_err() {
                        break;
                    }
                }
            });
            self.join.push(ka_join);
        }

        // --- Reader task: drains TCP, strips IAC, decodes, emits ----
        let encoding = self.encoding;
        let login_done = self.login_done.clone();
        let username = self.config.username.clone().unwrap_or_default();
        let password = self.config.password.clone().unwrap_or_default();
        let app_r = app.clone();
        let sid = session_id.clone();
        let writer_tx_for_login = tx.clone();
        let reader_cancel = self.cancel.clone();
        let log_mgr: super::log_manager::LogManager = app
            .state::<super::log_manager::LogManager>()
            .inner()
            .clone();

        let reader_join = tokio::spawn(async move {
            log::info!("telnet reader task started for {sid}");
            let mut rd = read_half;
            let mut buf = [0u8; 4096];
            let mut login_state = if username.is_empty() && password.is_empty() {
                LoginState::Done
            } else if username.is_empty() {
                LoginState::WaitingForPassword
            } else {
                LoginState::WaitingForUsername
            };
            let (username_line, password_line) = match login_lines(encoding, &username, &password) {
                Ok(lines) => lines,
                Err(e) => {
                    // The connection is fine, so leave the login to the user and
                    // say why it did not happen on its own.
                    log::warn!("telnet {sid}: auto-login skipped: {e}");
                    emit_session_data(&app_r, &sid, format!("[Auto-login {e}]\r\n"));
                    login_state = LoginState::Done;
                    *login_done.lock().await = true;
                    Default::default()
                }
            };
            // Tail of recently-decoded text, used for prompt detection.
            let mut tail = String::new();
            // Keeps a character split across two reads intact.
            let mut decoder = StreamDecoder::new(encoding);
            // Keeps a negotiation command split across two reads intact.
            let mut iac = IacParser::default();

            loop {
                let read = tokio::select! {
                    biased;
                    _ = reader_cancel.cancelled() => {
                        // disconnect() initiated teardown: stop without a
                        // 'disconnected' emit, the frontend is removing the pane.
                        break;
                    }
                    read = rd.read(&mut buf) => read,
                };
                let n = match read {
                    Ok(0) => {
                        log::info!("telnet {sid}: read returned 0 (remote closed)");
                        emit_session_status(&app_r, &sid, "disconnected");
                        break;
                    }
                    Ok(n) => n,
                    Err(e) => {
                        log::error!("telnet {sid}: read error: {e}");
                        emit_session_error(&app_r, &sid, humanize_read_error(&e));
                        emit_session_status(&app_r, &sid, "disconnected");
                        break;
                    }
                };
                log::debug!("telnet {sid}: read {n} bytes");
                // A late server `DO NAWS` is answered with the connect-time size;
                // live window resizes still push fresh NAWS via WriterCmd::Resize.
                let (cleaned, response) = iac.feed(&buf[..n], (naws_cols, naws_rows));
                if !response.is_empty() {
                    log::debug!(
                        "telnet {sid}: sending {} bytes of IAC response",
                        response.len()
                    );
                    let _ = writer_tx_for_login.send(WriterCmd::Bytes(response)).await;
                }
                if cleaned.is_empty() {
                    log::debug!("telnet {sid}: {n} bytes all stripped as IAC");
                    continue;
                }
                let mut text = decoder.decode(&cleaned);

                // Auto-login state machine
                if login_state != LoginState::Done {
                    tail.push_str(&text);
                    if tail.len() > 256 {
                        // Advance the cut to a char boundary: `cut` is a byte
                        // offset, and drain(..cut) panics if it splits a
                        // multi-byte UTF-8 char (e.g. a multibyte login banner).
                        let mut cut = tail.len() - 256;
                        while cut < tail.len() && !tail.is_char_boundary(cut) {
                            cut += 1;
                        }
                        tail.drain(..cut);
                    }
                    match login_state {
                        LoginState::WaitingForUsername => {
                            // Only react to a username prompt while we still have
                            // a username to send. We deliberately do NOT fall
                            // through on a password prompt here: a malicious or
                            // unusual banner whose text ends in "...Password:"
                            // before the real username prompt would otherwise
                            // cause us to dispatch the user's password into the
                            // username field.
                            if is_username_prompt(&tail) {
                                let _ = writer_tx_for_login
                                    .send(WriterCmd::Bytes(username_line.clone()))
                                    .await;
                                login_state = LoginState::WaitingForPassword;
                                tail.clear();
                            }
                        }
                        LoginState::WaitingForPassword => {
                            if is_password_prompt(&tail) {
                                let _ = writer_tx_for_login
                                    .send(WriterCmd::Bytes(password_line.clone()))
                                    .await;
                                login_state = LoginState::Done;
                                *login_done.lock().await = true;
                                tail.clear();
                            }
                        }
                        LoginState::Done => {}
                    }
                }

                // Coalesce whatever has ALREADY arrived behind this chunk into
                // one emit: each `session-data` event costs a serde_json escape
                // pass plus a WebView2 ExecuteScript hop, and a bulk dump
                // (`display current-configuration`) arrives far quicker than the
                // UI absorbs it. `now_or_never` takes only what is ready this
                // instant, so nothing is delayed waiting for more.
                //
                // Skipped until auto-login is Done so the prompt state machine
                // above keeps seeing chunks exactly as they arrive off the wire.
                let mut closed = false;
                let mut drain_error = None;
                while login_state == LoginState::Done && text.len() < MAX_COALESCE_BYTES {
                    match rd.read(&mut buf).now_or_never() {
                        Some(Ok(0)) => {
                            closed = true;
                            break;
                        }
                        Some(Ok(more)) => {
                            let (cleaned, response) =
                                iac.feed(&buf[..more], (naws_cols, naws_rows));
                            if !response.is_empty() {
                                let _ = writer_tx_for_login.send(WriterCmd::Bytes(response)).await;
                            }
                            if cleaned.is_empty() {
                                continue;
                            }
                            decoder.decode_into(&cleaned, &mut text);
                        }
                        Some(Err(e)) => {
                            drain_error = Some(e);
                            break;
                        }
                        // Nothing queued right now: stop draining.
                        None => break,
                    }
                }

                // Empty when every read so far ended mid-character: the decoder
                // holds those bytes until the rest arrives.
                if !text.is_empty() {
                    // Clone only when a log will consume it; emit first so the
                    // UI never waits on a disk write.
                    if log_mgr.is_logging_active() {
                        emit_session_data(&app_r, &sid, text.clone());
                        log_mgr.write(&sid, &text).await;
                    } else {
                        emit_session_data(&app_r, &sid, text);
                    }
                }

                // A close or error that arrived mid-drain is reported only after
                // the output preceding it has been emitted.
                if let Some(e) = drain_error {
                    log::error!("telnet {sid}: read error: {e}");
                    emit_session_error(&app_r, &sid, humanize_read_error(&e));
                    emit_session_status(&app_r, &sid, "disconnected");
                    break;
                }
                if closed {
                    log::info!("telnet {sid}: read returned 0 (remote closed)");
                    emit_session_status(&app_r, &sid, "disconnected");
                    break;
                }
            }
            log_mgr.stop_logging(&sid).await;
            log::info!("telnet reader task ended for {sid}");
        });
        self.join.push(reader_join);

        Ok(())
    }

    async fn write(&mut self, data: &[u8]) -> Result<(), SessionError> {
        let tx = self
            .writer_tx
            .as_ref()
            .ok_or_else(|| SessionError::Other("session not connected".into()))?;

        // Encode outgoing UTF-8 text into the configured encoding.
        // The frontend sends strings as UTF-8 bytes; re-decode to &str then encode.
        let as_str = std::str::from_utf8(data)
            .map_err(|e| SessionError::Protocol(format!("invalid utf-8: {e}")))?;
        let bytes = encode_for_wire(self.encoding, as_str)?;
        tx.send(WriterCmd::Bytes(bytes))
            .await
            .map_err(|e| SessionError::Other(format!("writer channel closed: {e}")))?;
        Ok(())
    }

    async fn resize(&mut self, cols: u16, rows: u16) -> Result<(), SessionError> {
        if let Some(tx) = &self.writer_tx {
            let _ = tx.send(WriterCmd::Resize(cols, rows)).await;
        }
        Ok(())
    }

    fn set_encoding(&mut self, encoding: &str) {
        self.encoding = encoding_for(encoding);
        self.config.encoding = encoding.to_string();
    }

    async fn disconnect(&mut self) -> Result<(), SessionError> {
        self.cancel.cancel();
        if let Some(tx) = self.writer_tx.take() {
            let _ = tx.send(WriterCmd::Close).await;
        }
        if let Some(jh) = self.jumpbox_handle.take() {
            let _ = jh
                .disconnect(russh::Disconnect::ByApplication, "bye", "en")
                .await;
        }
        // The cancel above wakes the reader and keepalive tasks and Close ends
        // the writer, so they all finish well inside the grace period.
        join_or_abort(
            std::mem::take(&mut self.join),
            "Telnet",
            DISCONNECT_DRAIN_MS,
        )
        .await;
        Ok(())
    }
}

impl Drop for TelnetSession {
    fn drop(&mut self) {
        // See `SshSession`'s Drop: stops an orphaned bastion handshake.
        self.cancel.cancel();
        if self.writer_tx.is_some() {
            log::warn!("TelnetSession dropped without calling disconnect()");
            abort_all(std::mem::take(&mut self.join));
        }
    }
}

// --- Tests -------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    /// `process_iac_partial` without the consumed count: `(clean_data, response)`.
    fn process_iac(data: &[u8], naws: (u16, u16)) -> (Vec<u8>, Vec<u8>) {
        let (out, resp, _) = process_iac_partial(data, naws);
        (out, resp)
    }

    /// Test-only convenience over `process_iac`: returns just the cleaned
    /// data half, so these cases exercise the production IAC parser directly.
    fn strip_iac(data: &[u8]) -> Vec<u8> {
        process_iac(data, (80, 24)).0
    }

    #[test]
    fn subnegotiation_with_an_escaped_ff_before_f0_is_not_cut_short() {
        // IAC SB 0x55 FF FF F0 'x' IAC SE, then "A": FF FF F0 'x' is body data.
        // Cut short at the F0, the 'x' used to leak onto the screen.
        let input = [IAC, SB, 0x55, IAC, IAC, SE, b'x', IAC, SE, b'A'];
        assert_eq!(strip_iac(&input), b"A".to_vec());
    }

    #[test]
    fn wire_text_is_encoded_and_ff_doubled() {
        // Latin-1-style single-byte encoding: ä is one byte, ÿ is 0xFF and doubled.
        let enc = encoding_rs::WINDOWS_1252;
        assert_eq!(
            encode_for_wire(enc, "p\u{e4}ss\r\n").unwrap(),
            vec![b'p', 0xE4, b's', b's', b'\r', b'\n']
        );
        assert_eq!(encode_for_wire(enc, "\u{ff}").unwrap(), vec![0xFF, 0xFF]);
        let sjis = encoding_rs::SHIFT_JIS;
        assert_eq!(encode_for_wire(sjis, "\u{3042}").unwrap(), vec![0x82, 0xA0]);
    }

    #[test]
    fn auto_login_sends_both_lines_or_neither() {
        let sjis = encoding_rs::SHIFT_JIS;
        assert_eq!(
            login_lines(sjis, "admin", "pw").unwrap(),
            (b"admin\r\n".to_vec(), b"pw\r\n".to_vec())
        );
        let err = login_lines(sjis, "admin", "p\u{e9}w").unwrap_err();
        assert!(err.to_string().contains("Shift_JIS"));
        // The message is shown and logged: it must not quote the password.
        assert!(!err.to_string().contains('\u{e9}'));
    }

    #[test]
    fn strip_iac_plain_passthrough() {
        let input = b"hello world\r\n";
        assert_eq!(strip_iac(input), input.to_vec());
    }

    #[test]
    fn strip_iac_doubled_ff_unescapes() {
        let input = [b'a', IAC, IAC, b'b'];
        assert_eq!(strip_iac(&input), vec![b'a', IAC, b'b']);
    }

    #[test]
    fn strip_iac_will_wont_do_dont() {
        // IAC DO ECHO, then "x"
        let input = [IAC, DO, 0x01, b'x'];
        assert_eq!(strip_iac(&input), vec![b'x']);
        let input = [IAC, WILL, 0x03, b'y'];
        assert_eq!(strip_iac(&input), vec![b'y']);
        let input = [IAC, WONT, 0x01, b'z'];
        assert_eq!(strip_iac(&input), vec![b'z']);
        let input = [IAC, DONT, 0x01, b'w'];
        assert_eq!(strip_iac(&input), vec![b'w']);
    }

    #[test]
    fn strip_iac_subnegotiation() {
        // IAC SB NAWS 00 50 00 18 IAC SE then "A"
        let input = [IAC, SB, NAWS, 0x00, 0x50, 0x00, 0x18, IAC, SE, b'A'];
        assert_eq!(strip_iac(&input), vec![b'A']);
    }

    #[test]
    fn strip_iac_mixed() {
        // "hi" + IAC DO ECHO + " " + IAC IAC + "!"
        let input = [b'h', b'i', IAC, DO, 0x01, b' ', IAC, IAC, b'!'];
        assert_eq!(strip_iac(&input), b"hi \xFF!".to_vec());
    }

    #[test]
    fn strip_iac_unterminated_sb_dropped() {
        // IAC SB ... without SE — everything from IAC is dropped.
        let input = [b'a', IAC, SB, 0x01, 0x02, 0x03];
        assert_eq!(strip_iac(&input), vec![b'a']);
    }

    #[test]
    fn username_prompt_detection() {
        assert!(is_username_prompt("login:"));
        assert!(is_username_prompt("Username: "));
        assert!(is_username_prompt("switch login:"));
        assert!(!is_username_prompt("Password:"));
        assert!(!is_username_prompt("welcome"));
    }

    #[test]
    fn password_prompt_detection() {
        assert!(is_password_prompt("Password:"));
        assert!(is_password_prompt("password: "));
        assert!(!is_password_prompt("login:"));
    }

    #[test]
    fn process_iac_responds_to_do_naws_with_will_and_size() {
        let input = [IAC, DO, NAWS];
        let (clean, resp) = process_iac(&input, (80, 24));
        assert!(clean.is_empty());
        // Expect IAC WILL NAWS followed by an IAC SB NAWS ... IAC SE frame.
        assert_eq!(&resp[..3], &[IAC, WILL, NAWS]);
        assert_eq!(&resp[3..5], &[IAC, SB]);
        assert_eq!(resp[5], NAWS);
        assert_eq!(&resp[resp.len() - 2..], &[IAC, SE]);
    }

    #[test]
    fn process_iac_do_naws_embeds_resolved_size() {
        // The DO NAWS reply must carry the connect-time size passed in, not a
        // hardcoded 80x24 — that width is what a fixed-size session pins to.
        let input = [IAC, DO, NAWS];
        let (_clean, resp) = process_iac(&input, (300, 100));
        // ...IAC SB NAWS <cols hi> <cols lo> <rows hi> <rows lo> IAC SE
        assert_eq!(&resp[3..], &[IAC, SB, NAWS, 1, 44, 0, 100, IAC, SE]);
    }

    #[test]
    fn process_iac_declines_unknown_do() {
        let input = [IAC, DO, 0x20];
        let (_clean, resp) = process_iac(&input, (80, 24));
        assert_eq!(resp, vec![IAC, WONT, 0x20]);
    }

    #[test]
    fn process_iac_accepts_will_echo_and_sga() {
        let input = [IAC, WILL, OPT_ECHO, IAC, WILL, OPT_SGA, IAC, WILL, 0x20];
        let (_clean, resp) = process_iac(&input, (80, 24));
        assert_eq!(
            resp,
            vec![IAC, DO, OPT_ECHO, IAC, DO, OPT_SGA, IAC, DONT, 0x20]
        );
    }

    #[test]
    fn process_iac_responds_to_ttype_send() {
        // IAC SB TTYPE SEND IAC SE
        let input = [IAC, SB, OPT_TTYPE, 0x01, IAC, SE];
        let (clean, resp) = process_iac(&input, (80, 24));
        assert!(clean.is_empty());
        assert_eq!(&resp[..4], &[IAC, SB, OPT_TTYPE, 0]);
        assert_eq!(&resp[resp.len() - 2..], &[IAC, SE]);
        let body = &resp[4..resp.len() - 2];
        assert_eq!(body, b"XTERM-256COLOR");
    }

    /// Feed `input` split at `cut` and return everything the parser produced.
    fn feed_split(input: &[u8], cut: usize) -> (Vec<u8>, Vec<u8>) {
        let mut parser = IacParser::default();
        let (mut clean, mut resp) = parser.feed(&input[..cut], (80, 24));
        let (clean2, resp2) = parser.feed(&input[cut..], (80, 24));
        clean.extend(clean2);
        resp.extend(resp2);
        (clean, resp)
    }

    #[test]
    fn iac_parser_answers_a_do_split_across_reads() {
        let input = [IAC, DO, OPT_TTYPE, b'x'];
        for cut in 1..3 {
            let mut parser = IacParser::default();
            let (clean, resp) = parser.feed(&input[..cut], (80, 24));
            assert!(clean.is_empty(), "cut {cut}");
            assert!(resp.is_empty(), "cut {cut}");
            let (clean, resp) = parser.feed(&input[cut..], (80, 24));
            // The option byte must not leak onto the screen.
            assert_eq!(clean, vec![b'x'], "cut {cut}");
            assert_eq!(resp, vec![IAC, WILL, OPT_TTYPE], "cut {cut}");
        }
    }

    #[test]
    fn iac_parser_answers_a_split_subnegotiation_exactly_once() {
        let input = [IAC, SB, OPT_TTYPE, 0x01, IAC, SE];
        let (_, whole) = process_iac(&input, (80, 24));
        for cut in 0..=input.len() {
            let (clean, resp) = feed_split(&input, cut);
            assert!(clean.is_empty(), "cut {cut}");
            assert_eq!(resp, whole, "cut {cut}");
        }
    }

    #[test]
    fn iac_parser_unescapes_a_split_doubled_ff_once() {
        let (clean, resp) = feed_split(&[b'a', IAC, IAC, b'b'], 2);
        assert_eq!(clean, vec![b'a', IAC, b'b']);
        assert!(resp.is_empty());
    }

    #[test]
    fn iac_parser_passes_text_before_a_trailing_iac_through_at_once() {
        let mut parser = IacParser::default();
        let (clean, _) = parser.feed(&[b'a', b'b', b'c', IAC], (80, 24));
        assert_eq!(clean, b"abc".to_vec());
        let (clean, resp) = parser.feed(&[DO, NAWS], (80, 24));
        assert!(clean.is_empty());
        assert_eq!(&resp[..3], &[IAC, WILL, NAWS]);
    }

    #[test]
    fn iac_parser_drops_a_subnegotiation_that_never_ends() {
        let mut parser = IacParser::default();
        let (clean, _) = parser.feed(&[IAC, SB, OPT_TTYPE], (80, 24));
        assert!(clean.is_empty());
        let (clean, _) = parser.feed(&[0u8; MAX_IAC_CARRY], (80, 24));
        assert!(clean.is_empty());
        assert!(parser.carry.is_empty());
        // Ordinary data flows again afterwards.
        let (clean, _) = parser.feed(b"login:", (80, 24));
        assert_eq!(clean, b"login:".to_vec());
    }

    #[test]
    fn naws_frame_encoding() {
        let f = naws_frame(80, 24);
        assert_eq!(f, [IAC, SB, NAWS, 0, 80, 0, 24, IAC, SE]);
        let f = naws_frame(300, 100);
        assert_eq!(f, [IAC, SB, NAWS, 1, 44, 0, 100, IAC, SE]);
    }

    #[test]
    fn naws_frame_doubles_a_255_byte() {
        assert_eq!(
            naws_frame(255, 24),
            [IAC, SB, NAWS, 0, IAC, IAC, 0, 24, IAC, SE]
        );
        assert_eq!(
            naws_frame(511, 255),
            [IAC, SB, NAWS, 1, IAC, IAC, 0, IAC, IAC, IAC, SE]
        );
    }

    #[test]
    fn debug_redacts_password() {
        let cfg = TelnetConfig {
            host: "h".into(),
            port: 23,
            username: Some("u".into()),
            password: Some("hunter2".into()),
            encoding: "utf8".into(),
            keepalive_interval_secs: 0,
            connect_timeout_secs: 5,
            jumpbox: None,
        };
        let s = format!("{cfg:?}");
        assert!(!s.contains("hunter2"), "password leaked: {s}");
        assert!(s.contains("redacted"));
    }

    // -- validate produces humanized config errors --

    #[test]
    fn validate_empty_host_message() {
        let cfg = TelnetConfig {
            host: "".into(),
            port: 23,
            username: None,
            password: None,
            encoding: "utf8".into(),
            keepalive_interval_secs: 0,
            connect_timeout_secs: 5,
            jumpbox: None,
        };
        let err = cfg.validate().unwrap_err();
        assert_eq!(err.to_string(), "Host is required");
    }

    #[test]
    fn validate_rejects_host_with_metachars() {
        let cfg = TelnetConfig {
            host: "192.0.2.20; reboot".into(),
            port: 23,
            username: None,
            password: None,
            encoding: "utf8".into(),
            keepalive_interval_secs: 0,
            connect_timeout_secs: 5,
            jumpbox: None,
        };
        let err = cfg.validate().unwrap_err();
        assert_eq!(err.to_string(), "Host contains invalid characters");
    }

    #[test]
    fn validate_zero_port_message() {
        let cfg = TelnetConfig {
            host: "h".into(),
            port: 0,
            username: None,
            password: None,
            encoding: "utf8".into(),
            keepalive_interval_secs: 0,
            connect_timeout_secs: 5,
            jumpbox: None,
        };
        let err = cfg.validate().unwrap_err();
        assert_eq!(err.to_string(), "Port must be 1-65535");
    }
}

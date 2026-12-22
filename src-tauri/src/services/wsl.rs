use async_trait::async_trait;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, PtySize};
use serde::Deserialize;
use std::io::{Read as IoRead, Write as IoWrite};
use std::sync::Arc;
use tauri::{AppHandle, Manager};
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use super::read_pump::{spawn_read_pump, ReadStep};
use super::session_service::{
    abort_all, emit_session_status, humanize_pty_error, humanize_read_error, humanize_spawn_error,
    join_or_abort, resolve_initial_pty_size, SessionError, SessionService, StreamDecoder,
    DISCONNECT_DRAIN_MS,
};

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

#[derive(Debug, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct WslConfig {
    /// WSL distribution name (e.g. "Ubuntu"). Empty = default distribution.
    #[serde(default)]
    pub distribution: Option<String>,

    /// Accepted and ignored: a ConPTY always speaks UTF-8 (see `write`).
    #[serde(default = "default_encoding")]
    pub encoding: String,
}

fn default_encoding() -> String {
    "utf8".to_string()
}

impl WslConfig {
    pub fn validate(&self) -> Result<(), SessionError> {
        if let Some(ref distro) = self.distribution {
            if !distro.is_empty() {
                // Defense-in-depth: reject shell metacharacters explicitly
                // before regex validation. portable_pty passes argv as an
                // array (no shell interpretation), but this guards against
                // future changes and any platform-specific quoting quirks.
                const BLOCKED_CHARS: &[char] = &[
                    '$', '`', '!', '(', ')', ';', '&', '|', '>', '<', '\n', '\r', '\t', ' ', '"',
                    '\'', '\\',
                ];
                if distro.chars().any(|c| BLOCKED_CHARS.contains(&c)) {
                    return Err(SessionError::InvalidConfig(format!(
                        "invalid WSL distribution name: {distro}"
                    )));
                }

                use std::sync::OnceLock;
                static RE: OnceLock<regex_lite::Regex> = OnceLock::new();
                let re = RE.get_or_init(|| {
                    regex_lite::Regex::new(r"^[a-zA-Z0-9_][a-zA-Z0-9_.\-]{0,62}$").unwrap()
                });
                if !re.is_match(distro) {
                    return Err(SessionError::InvalidConfig(format!(
                        "invalid WSL distribution name: {distro}"
                    )));
                }
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Environment variable sanitization (shared logic with local.rs)
// ---------------------------------------------------------------------------

use super::sensitive_env::sanitized_env;

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

enum WriterCmd {
    Bytes(Vec<u8>),
    Resize(u16, u16),
    Close,
}

pub struct WslSession {
    config: WslConfig,
    writer_tx: Option<mpsc::Sender<WriterCmd>>,
    /// Kills the child `wsl.exe` on disconnect so the PTY closes and the blocking
    /// `reader.read()` returns EOF. Without it an idle session leaks its process
    /// and pinned threads (see disconnect()).
    killer: Option<Box<dyn ChildKiller + Send + Sync>>,
    join: Vec<JoinHandle<()>>,
    /// Cancelled by disconnect() so the read pump's tasks end without emitting
    /// a redundant 'disconnected' (the close was user-driven).
    cancel: CancellationToken,
}

impl WslSession {
    pub fn new(config: WslConfig) -> Self {
        Self {
            config,
            writer_tx: None,
            killer: None,
            join: Vec::new(),
            cancel: CancellationToken::new(),
        }
    }
}

#[async_trait]
impl SessionService for WslSession {
    async fn connect(&mut self, app: AppHandle, session_id: String) -> Result<(), SessionError> {
        self.config.validate()?;

        let distro_desc = self
            .config
            .distribution
            .as_deref()
            .filter(|d| !d.is_empty())
            .unwrap_or("(default)");
        log::info!("wsl: spawning distribution={distro_desc} (session {session_id})");

        // Same pre-connect sizing contract as SSH/Telnet/local (ADR-016): use the
        // grid the renderer already reported rather than a hardcoded 80x24.
        let (pty_cols, pty_rows) = resolve_initial_pty_size(&app, &session_id).await;
        let pty_system = native_pty_system();
        let pty_pair = pty_system
            .openpty(PtySize {
                rows: pty_rows,
                cols: pty_cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| SessionError::ConnectionFailed(humanize_pty_error("wsl.exe", &e)))?;

        let mut cmd = CommandBuilder::new("wsl.exe");

        // If a specific distribution is requested, pass -d
        if let Some(ref distro) = self.config.distribution {
            if !distro.is_empty() {
                cmd.args(["-d", distro]);
            }
        }

        // Sanitized environment
        cmd.env_clear();
        for (k, v) in sanitized_env() {
            cmd.env(k, v);
        }
        cmd.env("TERM", "xterm-256color");

        let child = pty_pair
            .slave
            .spawn_command(cmd)
            .map_err(|e| SessionError::ConnectionFailed(humanize_spawn_error("wsl.exe", &e)))?;

        // Grab a killer handle before `child` is moved into the watcher task, so
        // disconnect() can force-terminate wsl.exe. Killing it closes the PTY,
        // which unblocks the synchronous `reader.read()` (join_or_abort can only
        // *detach* — not cancel — a task parked in a blocking syscall).
        self.killer = Some(child.clone_killer());

        drop(pty_pair.slave);

        let reader = pty_pair
            .master
            .try_clone_reader()
            .map_err(|e| SessionError::ConnectionFailed(humanize_pty_error("wsl.exe", &e)))?;
        let writer = pty_pair
            .master
            .take_writer()
            .map_err(|e| SessionError::ConnectionFailed(humanize_pty_error("wsl.exe", &e)))?;

        let master = Arc::new(Mutex::new(pty_pair.master));

        let (tx, mut rx) = mpsc::channel::<WriterCmd>(64);
        self.writer_tx = Some(tx);

        emit_session_status(&app, &session_id, "connected");

        // --- Child watcher task ---
        // On Windows ConPTY, the master reader may not get EOF when the shell
        // exits unless we actively wait on the child process. Authoritative
        // source for session-end on Windows.
        let log_mgr: super::log_manager::LogManager = app
            .state::<super::log_manager::LogManager>()
            .inner()
            .clone();
        let app_w = app.clone();
        let sid_w = session_id.clone();
        let log_mgr_w = log_mgr.clone();
        let watcher_join = tokio::spawn(async move {
            let exit_result = tokio::task::spawn_blocking(move || {
                let mut child = child;
                child.wait()
            })
            .await;
            match exit_result {
                Ok(Ok(status)) => {
                    log::info!("wsl {sid_w}: shell exited: {status:?}")
                }
                Ok(Err(e)) => log::warn!("wsl {sid_w}: child.wait error: {e}"),
                Err(e) => log::warn!("wsl {sid_w}: child wait task error: {e}"),
            }
            log_mgr_w.stop_logging(&sid_w).await;
            emit_session_status(&app_w, &sid_w, "disconnected");
        });
        self.join.push(watcher_join);

        // --- Writer task ---
        let master_for_resize = master.clone();
        let writer_join = tokio::spawn(async move {
            let mut writer = writer;
            while let Some(cmd) = rx.recv().await {
                match cmd {
                    WriterCmd::Bytes(b) => {
                        if writer.write_all(&b).is_err() {
                            break;
                        }
                        let _ = writer.flush();
                    }
                    WriterCmd::Resize(cols, rows) => {
                        let m = master_for_resize.lock().await;
                        let _ = m.resize(PtySize {
                            rows,
                            cols,
                            pixel_width: 0,
                            pixel_height: 0,
                        });
                    }
                    WriterCmd::Close => break,
                }
            }
        });
        self.join.push(writer_join);

        // --- Reader thread + coalescing emitter (see services::read_pump) ---
        // Keeps a character split across two reads intact.
        let mut decoder = StreamDecoder::new(encoding_rs::UTF_8);
        let mut reader = reader;
        let mut buf = vec![0u8; 32 * 1024];
        // Moved into the closure so the pty master stays open for exactly as
        // long as the read loop runs, and is released when its thread ends.
        let master_keepalive = master;

        let (reader_join, emitter_join) = spawn_read_pump(
            app.clone(),
            session_id.clone(),
            log_mgr,
            "wsl",
            self.cancel.clone(),
            move || {
                let _keep = &master_keepalive;
                match reader.read(&mut buf) {
                    Ok(0) => ReadStep::Eof,
                    Ok(n) => ReadStep::Data(decoder.decode(&buf[..n])),
                    Err(e) => ReadStep::Error(humanize_read_error(&e)),
                }
            },
        );
        self.join.push(reader_join);
        self.join.push(emitter_join);

        Ok(())
    }

    /// Sent as UTF-8, whatever the encoding setting says: ConPTY reads its
    /// input as UTF-8. In Shift_JIS the second byte of `ポ` is `|`, so the
    /// shell ran what followed it as a command of its own.
    async fn write(&mut self, data: &[u8]) -> Result<(), SessionError> {
        if let Some(ref tx) = self.writer_tx {
            tx.send(WriterCmd::Bytes(data.to_vec()))
                .await
                .map_err(|_| SessionError::Other("writer channel closed".into()))?;
        }
        Ok(())
    }

    async fn resize(&mut self, cols: u16, rows: u16) -> Result<(), SessionError> {
        if let Some(ref tx) = self.writer_tx {
            let _ = tx.send(WriterCmd::Resize(cols, rows)).await;
        }
        Ok(())
    }

    /// Nothing to change: a ConPTY always speaks UTF-8 (see `write`).
    fn set_encoding(&mut self, _encoding: &str) {}

    async fn disconnect(&mut self) -> Result<(), SessionError> {
        // Kill the child FIRST: this closes the PTY and makes the blocking
        // reader.read() return EOF and the child watcher's wait() return, so the
        // tasks below actually finish instead of being detached and leaked (an
        // idle session produces no output, so the reader never unblocks on its own).
        if let Some(mut killer) = self.killer.take() {
            let _ = killer.kill();
        }
        self.cancel.cancel();
        if let Some(tx) = self.writer_tx.take() {
            let _ = tx.send(WriterCmd::Close).await;
        }
        join_or_abort(std::mem::take(&mut self.join), "WSL", DISCONNECT_DRAIN_MS).await;
        Ok(())
    }
}

impl Drop for WslSession {
    fn drop(&mut self) {
        // Safety net if disconnect() never ran: still kill the child so it and
        // its PTY don't outlive the session.
        if let Some(mut killer) = self.killer.take() {
            let _ = killer.kill();
        }
        if self.writer_tx.is_some() {
            log::warn!("WslSession dropped without calling disconnect()");
            abort_all(std::mem::take(&mut self.join));
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn input_is_utf8_whatever_the_encoding_setting() {
        let mut session = WslSession::new(
            serde_json::from_str(r#"{"distribution":"Ubuntu","encoding":"shift_jis"}"#).unwrap(),
        );
        session.set_encoding("shift_jis");
        let (tx, mut rx) = mpsc::channel(1);
        session.writer_tx = Some(tx);
        session.write("echo ポcalc\r".as_bytes()).await.unwrap();
        match rx.recv().await {
            Some(WriterCmd::Bytes(b)) => assert_eq!(b, "echo ポcalc\r".as_bytes()),
            _ => panic!("expected bytes"),
        }
    }

    #[test]
    fn config_validates_distribution_names() {
        // Valid names
        let valid = WslConfig {
            distribution: Some("Ubuntu".into()),
            encoding: "utf8".into(),
        };
        assert!(valid.validate().is_ok());

        let valid2 = WslConfig {
            distribution: Some("Ubuntu-22.04".into()),
            encoding: "utf8".into(),
        };
        assert!(valid2.validate().is_ok());

        // Empty = default, should be ok
        let empty = WslConfig {
            distribution: Some(String::new()),
            encoding: "utf8".into(),
        };
        assert!(empty.validate().is_ok());

        // None = default
        let none = WslConfig {
            distribution: None,
            encoding: "utf8".into(),
        };
        assert!(none.validate().is_ok());

        // Invalid: starts with dot
        let invalid = WslConfig {
            distribution: Some(".bad".into()),
            encoding: "utf8".into(),
        };
        assert!(invalid.validate().is_err());

        // Invalid: contains space
        let invalid2 = WslConfig {
            distribution: Some("has space".into()),
            encoding: "utf8".into(),
        };
        assert!(invalid2.validate().is_err());
    }

    #[test]
    fn config_deserializes() {
        let json = r#"{"distribution":"Ubuntu","encoding":"utf8"}"#;
        let cfg: WslConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.distribution.as_deref(), Some("Ubuntu"));
    }

    #[test]
    fn config_deserializes_minimal() {
        let json = r#"{}"#;
        let cfg: WslConfig = serde_json::from_str(json).unwrap();
        assert!(cfg.distribution.is_none());
        assert_eq!(cfg.encoding, "utf8");
    }
}

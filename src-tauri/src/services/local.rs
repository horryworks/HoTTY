use async_trait::async_trait;
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, PtySize};
use serde::Deserialize;
use std::io::{Read as IoRead, Write as IoWrite};
use std::sync::Arc;
use tauri::{AppHandle, Manager};
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;

use super::path_safety::is_unc_path;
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
pub struct LocalConfig {
    /// Shell type: "cmd", "powershell", or "git-bash"
    pub shell_type: String,

    /// Explicit path to the shell executable (optional, overrides auto-detect)
    #[serde(default)]
    pub shell_path: Option<String>,

    /// Accepted and ignored: a ConPTY always speaks UTF-8 (see `write`).
    #[serde(default = "default_encoding")]
    pub encoding: String,
}

fn default_encoding() -> String {
    "utf8".to_string()
}

impl LocalConfig {
    pub fn validate(&self) -> Result<(), SessionError> {
        match self.shell_type.as_str() {
            "cmd" | "powershell" | "git-bash" => Ok(()),
            other => Err(SessionError::InvalidConfig(format!(
                "unsupported shell type: {other}"
            ))),
        }
    }

    /// Resolve the shell executable path.
    pub fn resolve_shell_path(&self) -> Result<String, SessionError> {
        if let Some(ref explicit) = self.shell_path {
            if !explicit.is_empty() {
                // Reject UNC paths: spawning from a UNC path triggers SMB auth
                // and an NTLMv2 hash leak before the binary is fetched.
                if is_unc_path(explicit) {
                    return Err(SessionError::InvalidConfig(
                        "shell_path cannot be a UNC/network path".into(),
                    ));
                }
                return Ok(explicit.clone());
            }
        }
        match self.shell_type.as_str() {
            "cmd" => Ok(r"C:\Windows\System32\cmd.exe".to_string()),
            "powershell" => Ok("powershell.exe".to_string()),
            "git-bash" => {
                let candidates = [
                    r"C:\Program Files\Git\bin\bash.exe",
                    r"C:\Program Files (x86)\Git\bin\bash.exe",
                ];
                for c in &candidates {
                    if std::path::Path::new(c).exists() {
                        return Ok(c.to_string());
                    }
                }
                Err(SessionError::InvalidConfig(
                    "Git Bash not found. Install Git for Windows or specify shell_path.".into(),
                ))
            }
            other => Err(SessionError::InvalidConfig(format!(
                "unsupported shell type: {other}"
            ))),
        }
    }
}

// ---------------------------------------------------------------------------
// Environment variable sanitization
// ---------------------------------------------------------------------------

use super::sensitive_env::sanitized_env;

// ---------------------------------------------------------------------------
// Ctrl+C in local shells
// ---------------------------------------------------------------------------

/// Let programs in local tabs be stopped with Ctrl+C.
///
/// "Ignore Ctrl+C" is a per-process flag that Windows copies to every child.
/// A launcher that set it (some shells, scripts and terminals do) passed it to
/// HoTTY, and HoTTY then passed it to every shell it opened: `ping -t` in a
/// PowerShell tab could not be stopped, from the keyboard or over MCP.
/// Started from Explorer the flag is clear, so this only undoes an inherited
/// one. Call once at startup, before any shell is spawned.
pub fn accept_ctrl_c_in_children() {
    #[cfg(windows)]
    {
        // SAFETY: no handler is passed; with None this call only clears the
        // process's ignore-Ctrl+C flag, and it touches no memory of ours.
        if let Err(e) =
            unsafe { windows::Win32::System::Console::SetConsoleCtrlHandler(None, false) }
        {
            log::warn!("local: could not re-enable Ctrl+C for child shells: {e}");
        }
    }
}

// ---------------------------------------------------------------------------
// Service
// ---------------------------------------------------------------------------

enum WriterCmd {
    Bytes(Vec<u8>),
    Resize(u16, u16),
    Close,
}

pub struct LocalSession {
    config: LocalConfig,
    writer_tx: Option<mpsc::Sender<WriterCmd>>,
    /// Kills the child shell on disconnect so the PTY closes and the blocking
    /// `reader.read()` returns EOF. Without it an idle shell leaks its process
    /// and pinned threads (see disconnect()).
    killer: Option<Box<dyn ChildKiller + Send + Sync>>,
    join: Vec<JoinHandle<()>>,
    /// Cancelled by disconnect() so the read pump's tasks end without emitting
    /// a redundant 'disconnected' (the close was user-driven).
    cancel: CancellationToken,
}

impl LocalSession {
    pub fn new(config: LocalConfig) -> Self {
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
impl SessionService for LocalSession {
    async fn connect(&mut self, app: AppHandle, session_id: String) -> Result<(), SessionError> {
        self.config.validate()?;
        let shell_path = self.config.resolve_shell_path()?;

        log::info!(
            "local: spawning {shell_path} (type={}, session {session_id})",
            self.config.shell_type
        );

        // Honour the pre-connect `term_resize` the way SSH/Telnet do (ADR-016).
        // A tab reports its measured grid before connect; opening at a
        // hardcoded 80x24 ignored it.
        let (pty_cols, pty_rows) = resolve_initial_pty_size(&app, &session_id).await;
        let pty_system = native_pty_system();
        let pty_pair = pty_system
            .openpty(PtySize {
                rows: pty_rows,
                cols: pty_cols,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| SessionError::ConnectionFailed(humanize_pty_error(&shell_path, &e)))?;

        let mut cmd = CommandBuilder::new(&shell_path);

        // Git Bash: pass --login for proper profile sourcing
        if self.config.shell_type == "git-bash" {
            cmd.arg("--login");
        }

        // Start in the user's home directory. Resolved via `os_paths` rather
        // than reading USERPROFILE here: that had no fallback, so off Windows
        // the shell would silently start wherever the app happened to be.
        if let Some(home) = crate::services::os_paths::home_dir() {
            cmd.cwd(home.to_string_lossy().as_ref());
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
            .map_err(|e| SessionError::ConnectionFailed(humanize_spawn_error(&shell_path, &e)))?;

        // Grab a killer handle before `child` is moved into the watcher task, so
        // disconnect() can force-terminate the shell. Killing it closes the PTY,
        // which unblocks the synchronous `reader.read()` (join_or_abort can only
        // *detach* — not cancel — a task parked in a blocking syscall).
        self.killer = Some(child.clone_killer());

        // Drop the slave end — we communicate through the master
        drop(pty_pair.slave);

        let reader = pty_pair
            .master
            .try_clone_reader()
            .map_err(|e| SessionError::ConnectionFailed(humanize_pty_error(&shell_path, &e)))?;
        let writer = pty_pair
            .master
            .take_writer()
            .map_err(|e| SessionError::ConnectionFailed(humanize_pty_error(&shell_path, &e)))?;

        // Keep master alive for resize
        let master = Arc::new(Mutex::new(pty_pair.master));

        let (tx, mut rx) = mpsc::channel::<WriterCmd>(64);
        self.writer_tx = Some(tx);

        emit_session_status(&app, &session_id, "connected");

        // --- Child watcher task ---
        // On Windows ConPTY, the master reader may not get EOF when the shell
        // exits unless we actively wait on the child process. Spawn a watcher
        // that blocks on child.wait() and emits disconnected when the shell
        // terminates (e.g. user types `exit`). This is the authoritative
        // source for session-end on Windows; the reader's Ok(0) path remains
        // as a fallback for platforms where EOF propagates correctly.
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
                    log::info!("local {sid_w}: shell exited: {status:?}")
                }
                Ok(Err(e)) => log::warn!("local {sid_w}: child.wait error: {e}"),
                Err(e) => log::warn!("local {sid_w}: child wait task error: {e}"),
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
            "local",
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
        // idle shell produces no output, so the reader never unblocks on its own).
        if let Some(mut killer) = self.killer.take() {
            let _ = killer.kill();
        }
        self.cancel.cancel();
        if let Some(tx) = self.writer_tx.take() {
            let _ = tx.send(WriterCmd::Close).await;
        }
        join_or_abort(std::mem::take(&mut self.join), "Local", DISCONNECT_DRAIN_MS).await;
        Ok(())
    }
}

impl Drop for LocalSession {
    fn drop(&mut self) {
        // Safety net if disconnect() never ran: still kill the child so it and
        // its PTY don't outlive the session.
        if let Some(mut killer) = self.killer.take() {
            let _ = killer.kill();
        }
        if self.writer_tx.is_some() {
            log::warn!("LocalSession dropped without calling disconnect()");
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
        let mut session = LocalSession::new(
            serde_json::from_str(r#"{"shellType":"cmd","encoding":"shift_jis"}"#).unwrap(),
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
    fn config_validates_shell_types() {
        assert!(LocalConfig {
            shell_type: "cmd".into(),
            shell_path: None,
            encoding: "utf8".into()
        }
        .validate()
        .is_ok());
        assert!(LocalConfig {
            shell_type: "powershell".into(),
            shell_path: None,
            encoding: "utf8".into()
        }
        .validate()
        .is_ok());
        assert!(LocalConfig {
            shell_type: "git-bash".into(),
            shell_path: None,
            encoding: "utf8".into()
        }
        .validate()
        .is_ok());
        assert!(LocalConfig {
            shell_type: "zsh".into(),
            shell_path: None,
            encoding: "utf8".into()
        }
        .validate()
        .is_err());
    }

    #[test]
    fn resolve_cmd_path() {
        let cfg = LocalConfig {
            shell_type: "cmd".into(),
            shell_path: None,
            encoding: "utf8".into(),
        };
        let path = cfg.resolve_shell_path().unwrap();
        assert!(path.contains("cmd.exe"));
    }

    #[test]
    fn resolve_explicit_path() {
        let cfg = LocalConfig {
            shell_type: "cmd".into(),
            shell_path: Some("/custom/shell".into()),
            encoding: "utf8".into(),
        };
        assert_eq!(cfg.resolve_shell_path().unwrap(), "/custom/shell");
    }

    #[test]
    fn resolve_rejects_unc_shell_path() {
        let cfg = LocalConfig {
            shell_type: "cmd".into(),
            shell_path: Some(r"\\attacker\share\evil.exe".into()),
            encoding: "utf8".into(),
        };
        assert!(cfg.resolve_shell_path().is_err());

        let cfg = LocalConfig {
            shell_type: "cmd".into(),
            shell_path: Some("//attacker/share/evil.exe".into()),
            encoding: "utf8".into(),
        };
        assert!(cfg.resolve_shell_path().is_err());
    }

    #[test]
    fn config_deserializes() {
        let json = r#"{"shellType":"cmd","encoding":"utf8"}"#;
        let cfg: LocalConfig = serde_json::from_str(json).unwrap();
        assert_eq!(cfg.shell_type, "cmd");
        assert!(cfg.shell_path.is_none());
    }
}

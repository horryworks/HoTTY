//! SSH jumpbox (bastion) tunneling support.
//!
//! Establishes an SSH session to the jumpbox, then opens a `direct-tcpip`
//! channel forwarding to the real target host/port. The returned
//! [`JumpboxTunnel`] exposes the channel as a bidirectional async stream that
//! can be handed to `russh::client::connect_stream` (for SSH-over-SSH) or used
//! as a raw TCP replacement (for Telnet-over-SSH).
//!
//! The jumpbox SSH session must be kept alive for the lifetime of the
//! forwarded stream; dropping the `Handle` severs the tunnel.

use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;

use base64::Engine;
use russh::client::{self, Handle, Handler};
use russh::keys::ssh_key;
use russh::keys::{load_secret_key, PrivateKey, PrivateKeyWithHashAlg, PublicKeyOrCertificate};
use russh::ChannelMsg;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tokio::sync::{oneshot, Mutex, Notify};
use tokio_util::sync::CancellationToken;

use super::known_hosts::{
    check_known_host, default_known_hosts_path, known_hosts_save_warning, upsert_known_host,
    HostKeyCheck,
};
use super::path_safety::is_unc_path;
use super::session_service::{emit_to_owner, SessionError};
use super::ssh::{
    await_host_key_decision, humanize_ssh_error, should_try_keyboard_interactive, HostKeyDecision,
    HostKeyWait, MAX_CREDENTIAL_LEN, MAX_KEY_PATH_LEN, MAX_USERNAME_LEN,
};

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct JumpboxConfig {
    pub host: String,
    pub port: u16,
    pub username: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub private_key_path: Option<String>,
    #[serde(default)]
    pub private_key_passphrase: Option<String>,
}

impl std::fmt::Debug for JumpboxConfig {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("JumpboxConfig")
            .field("host", &self.host)
            .field("port", &self.port)
            .field("username", &self.username)
            .field("password", &self.password.as_ref().map(|_| "<redacted>"))
            .field("private_key_path", &self.private_key_path)
            .field(
                "private_key_passphrase",
                &self.private_key_passphrase.as_ref().map(|_| "<redacted>"),
            )
            .finish()
    }
}

impl JumpboxConfig {
    pub fn validate(&self) -> Result<(), SessionError> {
        // Mirrors `SshConfig::validate`. This used to be an emptiness check only,
        // which made the jumpbox the one connect path whose host never met
        // `validate_host` — and that host becomes the *pattern field* of a
        // known_hosts record (`upsert_known_host`). A value carrying a newline
        // therefore wrote two records, so one "Accept & remember" on the bastion
        // could pin an attacker-chosen key for an unrelated host, which would
        // then connect with no prompt at all. The host field is free text in the
        // UI and also arrives from an imported .htree, so this is the only gate.
        crate::services::net_validation::validate_host(&self.host)
            .map_err(|e| SessionError::InvalidConfig(format!("Jumpbox: {e}")))?;
        if self.port == 0 {
            return Err(SessionError::InvalidConfig(
                "Jumpbox port must be 1-65535".into(),
            ));
        }
        if self.username.trim().is_empty() {
            return Err(SessionError::InvalidConfig(
                "Jumpbox username is required".into(),
            ));
        }
        if self.username.len() > MAX_USERNAME_LEN {
            return Err(SessionError::InvalidConfig(
                "Jumpbox username is too long".into(),
            ));
        }
        if let Some(pw) = &self.password {
            if pw.len() > MAX_CREDENTIAL_LEN {
                return Err(SessionError::InvalidConfig(
                    "Jumpbox password is too long".into(),
                ));
            }
        }
        if let Some(pp) = &self.private_key_passphrase {
            if pp.len() > MAX_CREDENTIAL_LEN {
                return Err(SessionError::InvalidConfig(
                    "Jumpbox passphrase is too long".into(),
                ));
            }
        }
        if let Some(path) = &self.private_key_path {
            if path.len() > MAX_KEY_PATH_LEN {
                return Err(SessionError::InvalidConfig(
                    "Jumpbox private key path is too long".into(),
                ));
            }
        }
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// Host-key prompt payload (shares the `ssh-host-key-prompt` event)
// ---------------------------------------------------------------------------

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct SshHostKeyPromptPayload {
    session_id: String,
    host: String,
    port: u16,
    key_type: String,
    fingerprint: String,
    kind: String,
}

/// Session id suffix used to distinguish jumpbox host-key prompts from the
/// primary session's prompt. The frontend modal keys off this id opaquely.
pub fn jumpbox_prompt_session_id(base: &str) -> String {
    format!("{base}::jumpbox")
}

// ---------------------------------------------------------------------------
// Handler
// ---------------------------------------------------------------------------

pub struct JumpboxHandler {
    app: AppHandle,
    prompt_session_id: String,
    host: String,
    port: u16,
    known_hosts_path: PathBuf,
    /// Signalled the instant the bastion host-key prompt begins, so the connect
    /// timeout extends past the short network budget for the human wait.
    host_key_prompt_started: Arc<Notify>,
    /// The owning session's cancel token (see `SshHandler::cancel`): stops the
    /// bastion handshake at the host-key step once the connect is abandoned.
    cancel: CancellationToken,
}

impl Handler for JumpboxHandler {
    type Error = russh::Error;

    async fn check_server_key(
        &mut self,
        server_key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        // Host certificates are never offered (`host_key_certificates` stays
        // empty), so a certificate here is unexpected — refuse it rather than
        // trust a key known_hosts was never asked about.
        let PublicKeyOrCertificate::PublicKey {
            key: server_public_key,
            ..
        } = server_key
        else {
            log::error!("jumpbox: server presented a host certificate — refusing connection");
            return Ok(false);
        };
        let key_type = server_public_key.algorithm().as_str().to_string();
        let key_bytes = server_public_key.to_bytes().map_err(|e| {
            log::error!("jumpbox: failed to serialize server public key: {e}");
            russh::Error::Disconnect
        })?;
        let key_base64 = base64::engine::general_purpose::STANDARD.encode(&key_bytes);
        let fingerprint = server_public_key
            .fingerprint(ssh_key::HashAlg::Sha256)
            .to_string();

        // Refuse the connection if the known_hosts file cannot be read (permission
        // denied, partial read, disk failure, etc.) rather than treating the host as
        // new — see ssh.rs for the full rationale. The same MITM concern applies to
        // the bastion path.
        let check = match check_known_host(
            &self.known_hosts_path,
            &self.host,
            self.port,
            &key_type,
            &key_base64,
        ) {
            Ok(c) => c,
            Err(e) => {
                log::error!(
                    "jumpbox: failed to read known_hosts at {:?}: {e} — refusing connection",
                    self.known_hosts_path
                );
                return Err(russh::Error::Disconnect);
            }
        };

        let kind = match check {
            HostKeyCheck::Match => return Ok(true),
            HostKeyCheck::New => "new",
            HostKeyCheck::Mismatch { .. } => "changed",
        };

        // The connect was abandoned before the handshake got here: no prompt.
        if self.cancel.is_cancelled() {
            return Err(russh::Error::Disconnect);
        }

        let (tx, rx) = oneshot::channel::<HostKeyDecision>();
        register_pending_jumpbox_prompt(&self.prompt_session_id, tx).await;

        let payload = SshHostKeyPromptPayload {
            session_id: self.prompt_session_id.clone(),
            host: self.host.clone(),
            port: self.port,
            key_type: key_type.clone(),
            fingerprint,
            kind: kind.to_string(),
        };
        // Owner is keyed by the BASE session id; our prompt id has a
        // "::jumpbox" suffix. Strip it so the prompt targets the right window.
        let base_id = self
            .prompt_session_id
            .strip_suffix("::jumpbox")
            .unwrap_or(&self.prompt_session_id);
        emit_to_owner(&self.app, base_id, "ssh-host-key-prompt", payload);

        // Tell the connect wrapper the human prompt has started, so it stops
        // holding the whole handshake to the short network timeout.
        self.host_key_prompt_started.notify_one();

        let wait =
            await_host_key_decision(rx, &self.cancel, super::ssh::HOST_KEY_PROMPT_TIMEOUT).await;
        let decision = match wait {
            HostKeyWait::Decided(d) => d,
            HostKeyWait::Dismissed => return Err(russh::Error::Disconnect),
            HostKeyWait::TimedOut | HostKeyWait::Cancelled => {
                if matches!(wait, HostKeyWait::TimedOut) {
                    log::warn!(
                        "jumpbox: host-key prompt timed out after {}s for session {}; disconnecting",
                        super::ssh::HOST_KEY_PROMPT_TIMEOUT.as_secs(),
                        self.prompt_session_id
                    );
                } else {
                    log::info!(
                        "jumpbox: host-key prompt abandoned for session {}; connect was cancelled",
                        self.prompt_session_id
                    );
                }
                forget_jumpbox_prompt(&self.prompt_session_id).await;
                return Err(russh::Error::Disconnect);
            }
        };
        if !decision.accept {
            return Ok(false);
        }
        if decision.remember {
            // Atomic rewrite (drop superseded key + record new one in one pass)
            // so a concurrent connection never sees the host briefly absent.
            if let Err(e) = upsert_known_host(
                &self.known_hosts_path,
                &self.host,
                self.port,
                &key_type,
                &key_base64,
            ) {
                // Same handling as the target host (ssh.rs): the user asked for
                // the key to be remembered, so a silent failure would re-prompt
                // on every connect with no explanation.
                log::warn!(
                    "jumpbox: failed to update known_hosts entry for {}:{}: {e} — the new key will not be remembered",
                    self.host,
                    self.port
                );
                emit_to_owner(
                    &self.app,
                    base_id,
                    "ssh-known-hosts-warning",
                    known_hosts_save_warning(&self.host, self.port, &e),
                );
            }
        }
        Ok(true)
    }
}

// ---------------------------------------------------------------------------
// Pending-prompt map (shared with the primary SSH handler via
// `resolve_host_key_prompt`). We register the oneshot ourselves and delegate
// resolution back through the same `ssh_host_key_response` command.
// ---------------------------------------------------------------------------

use std::collections::HashMap;
use std::sync::OnceLock;

type PendingMap = Mutex<HashMap<String, oneshot::Sender<HostKeyDecision>>>;

fn jumpbox_pending_map() -> &'static PendingMap {
    static MAP: OnceLock<PendingMap> = OnceLock::new();
    MAP.get_or_init(|| Mutex::new(HashMap::new()))
}

async fn register_pending_jumpbox_prompt(session_id: &str, tx: oneshot::Sender<HostKeyDecision>) {
    if jumpbox_pending_map()
        .lock()
        .await
        .insert(session_id.to_string(), tx)
        .is_some()
    {
        log::warn!(
            "jumpbox: replacing existing pending host-key prompt for session {session_id}; prior waiter cancelled"
        );
    }
    // Also register in the shared ssh module's map so `ssh_host_key_response`
    // can route by the same session id.
    register_with_ssh_map(session_id.to_string()).await;
}

/// Drop a prompt the waiter gave up on (timeout or abandoned connect) from BOTH
/// maps. Removing only our own entry left the shim sender in ssh.rs's map, and
/// its relay task parked, until something else happened to clear that id.
async fn forget_jumpbox_prompt(prompt_session_id: &str) {
    jumpbox_pending_map().lock().await.remove(prompt_session_id);
    // Dropping the shim sender ends the relay task spawned below.
    super::ssh::remove_pending_prompt(prompt_session_id).await;
}

/// Bridge: install a forwarding oneshot into the ssh.rs pending map so that
/// `resolve_host_key_prompt(session_id, decision)` also reaches our jumpbox
/// waiter. We achieve this by registering a shim sender in ssh.rs that, when
/// fired, relays to our jumpbox map.
async fn register_with_ssh_map(prompt_session_id: String) {
    let (shim_tx, shim_rx) = oneshot::channel::<HostKeyDecision>();
    // Register the shim in ssh.rs so `ssh_host_key_response` wakes it.
    super::ssh::register_external_prompt(prompt_session_id.clone(), shim_tx).await;
    // Fan it out to our jumpbox map.
    tokio::spawn(async move {
        if let Ok(decision) = shim_rx.await {
            if let Some(tx) = jumpbox_pending_map()
                .lock()
                .await
                .remove(&prompt_session_id)
            {
                let _ = tx.send(decision);
            }
        }
    });
}

// ---------------------------------------------------------------------------
// Auth (mirrors ssh.rs::try_authenticate but accepting JumpboxConfig)
// ---------------------------------------------------------------------------

/// Convert a private-key load error into a short message for the jumpbox path.
fn humanize_jumpbox_load_key(raw: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.contains("bad decrypt")
        || lower.contains("incorrect passphrase")
        || lower.contains("decryption")
        || lower.contains("invalid passphrase")
    {
        return "Jumpbox: Wrong passphrase for private key".to_string();
    }
    format!("Jumpbox: Cannot read private key file: {}", raw.trim())
}

async fn authenticate_jumpbox(
    handle: &mut Handle<JumpboxHandler>,
    cfg: &JumpboxConfig,
    allow_sha1_rsa: bool,
) -> Result<(), SessionError> {
    if let Some(key_path) = &cfg.private_key_path {
        if is_unc_path(key_path) {
            return Err(SessionError::AuthFailed(
                "Jumpbox: Private key path cannot be a UNC/network path".to_string(),
            ));
        }
        let pk: PrivateKey = load_secret_key(key_path, cfg.private_key_passphrase.as_deref())
            .map_err(|e| SessionError::AuthFailed(humanize_jumpbox_load_key(&e.to_string())))?;
        let pk = Arc::new(pk);

        // Shares `ssh::publickey_hash_algs` rather than repeating the ladder: a
        // bastion is as likely to be old gear as the host behind it, and this
        // module is already a near-copy of `ssh` — one shared helper is one less
        // place for the two to drift.
        let negotiated = if pk.algorithm().is_rsa() {
            handle.best_supported_rsa_hash().await.ok().flatten()
        } else {
            None
        };

        for hash in super::ssh::publickey_hash_algs(&pk, negotiated, allow_sha1_rsa) {
            let key_with_hash = PrivateKeyWithHashAlg::new(Arc::clone(&pk), hash);
            let res = handle
                .authenticate_publickey(&cfg.username, key_with_hash)
                .await
                .map_err(|e| {
                    log::error!("jumpbox: publickey auth failed: {e}");
                    SessionError::AuthFailed("Jumpbox: Public key authentication failed".into())
                })?;
            if matches!(res, russh::client::AuthResult::Success) {
                return Ok(());
            }
        }
    }
    if let Some(pw) = &cfg.password {
        let res = handle
            .authenticate_password(&cfg.username, pw.clone())
            .await
            .map_err(|e| {
                log::error!("jumpbox: password auth failed: {e}");
                SessionError::AuthFailed("Jumpbox: Password authentication failed".into())
            })?;
        if matches!(res, russh::client::AuthResult::Success) {
            return Ok(());
        }

        // Same rule as the target-host path: never offer keyboard-interactive
        // unless the server's failure reply still lists it. A bastion is the
        // worst place to burn a second failed auth — it is usually the host
        // with the strictest lockout policy.
        if !should_try_keyboard_interactive(&res) {
            return Err(SessionError::AuthFailed(
                "Jumpbox: Authentication failed".into(),
            ));
        }

        let mut kb = handle
            .authenticate_keyboard_interactive_start(&cfg.username, None)
            .await
            .map_err(|e| {
                log::error!("jumpbox: kbd-interactive start failed: {e}");
                SessionError::AuthFailed(
                    "Jumpbox: Keyboard-interactive authentication failed".into(),
                )
            })?;
        loop {
            match kb {
                russh::client::KeyboardInteractiveAuthResponse::Success => return Ok(()),
                russh::client::KeyboardInteractiveAuthResponse::Failure { .. } => break,
                russh::client::KeyboardInteractiveAuthResponse::InfoRequest { prompts, .. } => {
                    let responses: Vec<String> = prompts.iter().map(|_| pw.clone()).collect();
                    kb = handle
                        .authenticate_keyboard_interactive_respond(responses)
                        .await
                        .map_err(|e| {
                            log::error!("jumpbox: kbd-interactive resp failed: {e}");
                            SessionError::AuthFailed(
                                "Jumpbox: Keyboard-interactive authentication failed".into(),
                            )
                        })?;
                }
            }
        }
    }
    Err(SessionError::AuthFailed(
        "Jumpbox: Authentication failed".into(),
    ))
}

// ---------------------------------------------------------------------------
// Tunnel
// ---------------------------------------------------------------------------

/// A live jumpbox SSH session with an open `direct-tcpip` channel.
///
/// Holds the SSH `Handle` for the lifetime of the forwarded stream. Dropping
/// this struct closes the underlying SSH connection to the jumpbox.
pub struct JumpboxTunnel {
    pub handle: Arc<Handle<JumpboxHandler>>,
    pub channel: russh::Channel<russh::client::Msg>,
}

impl JumpboxTunnel {
    /// Consume the tunnel and return a bidirectional async stream over the
    /// forwarded channel plus the handle (kept alive alongside the stream).
    pub fn into_stream(
        self,
    ) -> (
        Arc<Handle<JumpboxHandler>>,
        russh::ChannelStream<russh::client::Msg>,
    ) {
        (self.handle, self.channel.into_stream())
    }

    pub async fn disconnect(self) {
        let _ = self
            .handle
            .disconnect(russh::Disconnect::ByApplication, "bye", "en")
            .await;
    }
}

fn resolve_known_hosts_path(app: &AppHandle) -> PathBuf {
    let base = app
        .path()
        .app_config_dir()
        .unwrap_or_else(|_| std::env::temp_dir());
    let _ = std::fs::create_dir_all(&base);
    default_known_hosts_path(&base)
}

/// Establish an SSH session to the jumpbox and open a `direct-tcpip` channel
/// forwarded to `(target_host, target_port)`.
///
/// `cancel` is the owning session's token; firing it stops a bastion handshake
/// that is waiting on (or about to show) the host-key prompt.
#[allow(clippy::too_many_arguments)]
pub async fn establish_tunnel(
    app: AppHandle,
    session_id_base: &str,
    cfg: JumpboxConfig,
    target_host: &str,
    target_port: u16,
    connect_timeout_secs: u32,
    cancel: CancellationToken,
) -> Result<JumpboxTunnel, SessionError> {
    cfg.validate()?;

    let known_hosts_path = resolve_known_hosts_path(&app);
    let prompt_session_id = jumpbox_prompt_session_id(session_id_base);

    let preferred = super::ssh::load_preferred(&app)?;
    // Same reasoning as `ssh::connect`: the Protocols tab's `ssh-rsa` toggle is
    // where a user says their network needs SHA-1 RSA, so it gates the SHA-1
    // rung of the publickey ladder here too.
    let allow_sha1_rsa = preferred
        .key
        .contains(&ssh_key::Algorithm::Rsa { hash: None });

    let russh_config = Arc::new(client::Config {
        inactivity_timeout: Some(Duration::from_secs(3600)),
        preferred,
        ..client::Config::default()
    });

    // Signalled when the bastion host-key prompt begins, so the connect timeout
    // extends for the human wait (see ssh::connect_with_prompt_extension).
    let host_key_prompt_started = Arc::new(Notify::new());
    let handler = JumpboxHandler {
        app: app.clone(),
        prompt_session_id,
        host: cfg.host.clone(),
        port: cfg.port,
        known_hosts_path,
        host_key_prompt_started: host_key_prompt_started.clone(),
        cancel,
    };

    let addr = (cfg.host.as_str(), cfg.port);
    let connect_timeout = Duration::from_secs(connect_timeout_secs.max(1) as u64);
    let mut handle = super::ssh::connect_with_prompt_extension(
        client::connect(russh_config, addr, handler),
        host_key_prompt_started,
        connect_timeout,
        super::ssh::HOST_KEY_PROMPT_TIMEOUT,
    )
    .await
    .map_err(|_| {
        SessionError::ConnectionFailed(format!(
            "Jumpbox: Connection timed out ({connect_timeout_secs}s)"
        ))
    })?
    .map_err(|e| {
        let msg = humanize_ssh_error(&e.to_string());
        SessionError::ConnectionFailed(format!("Jumpbox: {msg}"))
    })?;

    let authenticated = authenticate_jumpbox(&mut handle, &cfg, allow_sha1_rsa).await;

    // Zeroize jumpbox credentials after use, whether or not they were accepted.
    {
        use zeroize::Zeroize;
        let mut cfg = cfg;
        if let Some(ref mut pw) = cfg.password {
            pw.zeroize();
        }
        if let Some(ref mut pp) = cfg.private_key_passphrase {
            pp.zeroize();
        }
    }
    authenticated?;

    let channel = handle
        .channel_open_direct_tcpip(target_host, target_port as u32, "127.0.0.1", 0)
        .await
        .map_err(|e| {
            log::error!("jumpbox: direct-tcpip to {target_host}:{target_port} failed: {e}");
            SessionError::ConnectionFailed("Jumpbox refused to forward to target host".into())
        })?;

    // Drain any initial control messages so we reach a data-ready state. We
    // don't await here; the caller will drive reads via the stream.
    let _ = ChannelMsg::Success; // silence unused warning in dead branches

    Ok(JumpboxTunnel {
        handle: Arc::new(handle),
        channel,
    })
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_rejects_empty_host() {
        let cfg = JumpboxConfig {
            host: "".into(),
            port: 22,
            username: "user".into(),
            password: None,
            private_key_path: None,
            private_key_passphrase: None,
        };
        assert!(cfg.validate().is_err());
    }

    #[test]
    fn validate_rejects_zero_port() {
        let cfg = JumpboxConfig {
            host: "jump.example".into(),
            port: 0,
            username: "user".into(),
            password: None,
            private_key_path: None,
            private_key_passphrase: None,
        };
        assert!(cfg.validate().is_err());
    }

    #[test]
    fn validate_rejects_empty_username() {
        let cfg = JumpboxConfig {
            host: "jump.example".into(),
            port: 22,
            username: "".into(),
            password: None,
            private_key_path: None,
            private_key_passphrase: None,
        };
        assert!(cfg.validate().is_err());
    }

    #[test]
    fn validate_accepts_minimal_valid_config() {
        let cfg = JumpboxConfig {
            host: "jump.example".into(),
            port: 22,
            username: "user".into(),
            password: Some("pw".into()),
            private_key_path: None,
            private_key_passphrase: None,
        };
        assert!(cfg.validate().is_ok());
    }

    #[test]
    fn jumpbox_prompt_session_id_format() {
        assert_eq!(jumpbox_prompt_session_id("s1"), "s1::jumpbox");
    }

    #[tokio::test]
    async fn answered_jumpbox_prompt_reaches_the_waiter_through_the_ssh_map() {
        let id = jumpbox_prompt_session_id("ajp-test");
        let (tx, rx) = oneshot::channel::<HostKeyDecision>();
        register_pending_jumpbox_prompt(&id, tx).await;
        let decision = HostKeyDecision {
            accept: true,
            remember: false,
        };
        assert!(super::super::ssh::resolve_host_key_prompt(&id, decision).await);
        let got = tokio::time::timeout(Duration::from_secs(2), rx)
            .await
            .expect("relay must deliver")
            .expect("sender must not be dropped");
        assert!(got.accept);
    }

    #[tokio::test]
    async fn forgotten_jumpbox_prompt_is_gone_from_both_maps() {
        // A7: a timed-out or abandoned bastion prompt used to leave its shim in
        // ssh.rs's map, so the id still looked pending there.
        let id = jumpbox_prompt_session_id("fjp-test");
        let (tx, rx) = oneshot::channel::<HostKeyDecision>();
        register_pending_jumpbox_prompt(&id, tx).await;

        forget_jumpbox_prompt(&id).await;

        assert!(!jumpbox_pending_map().lock().await.contains_key(&id));
        let decision = HostKeyDecision {
            accept: true,
            remember: false,
        };
        assert!(
            !super::super::ssh::resolve_host_key_prompt(&id, decision).await,
            "no shim may be left in the ssh map"
        );
        assert!(
            rx.await.is_err(),
            "the waiter's sender is dropped, not answered"
        );
    }

    #[test]
    fn debug_redacts_password_and_passphrase() {
        let cfg = JumpboxConfig {
            host: "jump.example".into(),
            port: 22,
            username: "user".into(),
            password: Some("hunter2".into()),
            private_key_path: Some("/k".into()),
            private_key_passphrase: Some("supersecret".into()),
        };
        let s = format!("{cfg:?}");
        assert!(!s.contains("hunter2"), "password leaked: {s}");
        assert!(!s.contains("supersecret"), "passphrase leaked: {s}");
        assert!(s.contains("redacted"));
    }

    fn cfg_with_host(host: &str) -> JumpboxConfig {
        JumpboxConfig {
            host: host.into(),
            port: 22,
            username: "user".into(),
            password: None,
            private_key_path: None,
            private_key_passphrase: None,
        }
    }

    /// The jumpbox host becomes the *pattern field* of a known_hosts record, so a
    /// value carrying a newline writes a second record — and one "Accept &
    /// remember" on the bastion would then pin an attacker-chosen key for an
    /// unrelated host, which later connects with no prompt at all. `SshConfig` has
    /// always run `validate_host`; the jumpbox was the one connect path that did
    /// not, and its host is free text in the UI and also arrives from an imported
    /// .htree.
    #[test]
    fn validate_refuses_a_host_that_could_forge_a_known_hosts_record() {
        for bad in [
            "evil.example ssh-ed25519 ATTACKERKEY\nprod-router.example",
            "evil.example ssh-ed25519 AAAA",
            "evil.example\tprod.example",
            "evil.example\rprod.example",
            "host;reboot",
            "host$(id)",
            "host|nc 10.0.0.1 1",
            "a,b.example",
            "   ",
        ] {
            assert!(
                cfg_with_host(bad).validate().is_err(),
                "host should have been refused: {bad:?}"
            );
        }
    }

    #[test]
    fn validate_still_accepts_ordinary_hosts() {
        for ok in ["jump.example", "10.0.0.1", "host_a.internal", "::1"] {
            assert!(
                cfg_with_host(ok).validate().is_ok(),
                "host should have been accepted: {ok:?}"
            );
        }
    }

    #[test]
    fn validate_refuses_over_long_credentials() {
        let mut long_user = cfg_with_host("jump.example");
        long_user.username = "u".repeat(MAX_USERNAME_LEN + 1);
        assert!(long_user.validate().is_err(), "username");

        let mut long_pw = cfg_with_host("jump.example");
        long_pw.password = Some("p".repeat(MAX_CREDENTIAL_LEN + 1));
        assert!(long_pw.validate().is_err(), "password");

        let mut long_pp = cfg_with_host("jump.example");
        long_pp.private_key_passphrase = Some("p".repeat(MAX_CREDENTIAL_LEN + 1));
        assert!(long_pp.validate().is_err(), "passphrase");

        let mut long_path = cfg_with_host("jump.example");
        long_path.private_key_path = Some("k".repeat(MAX_KEY_PATH_LEN + 1));
        assert!(long_path.validate().is_err(), "key path");
    }
}

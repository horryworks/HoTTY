use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use argon2::{Algorithm, Argon2, Params, Version};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde::Serialize;
use sha2::Sha256;
use std::sync::Arc;
use tauri::State;
use tauri_plugin_dialog::DialogExt;
use tokio::sync::Mutex;

use crate::services::dpapi::{
    decrypt_string, decrypt_string_allow_legacy, decrypt_v1_safe_string, encrypt_string,
};
use crate::services::session_service::humanize_fs_error;

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/// Magic number at the start of legacy (v1) .htree files (ASCII "HOTTY").
/// v1 files use PBKDF2-HMAC-SHA256 key derivation.
const MAGIC: &[u8; 5] = b"HOTTY";

/// Magic number for v2 .htree files (ASCII "HTRE2"). v2 files use Argon2id key
/// derivation and carry a 1-byte format version immediately after the magic.
const MAGIC_V2: &[u8; 5] = b"HTRE2";

/// Current v2 format version. Selects the Argon2id parameter set below; bump it
/// (and branch in `parse_htree_payload`) if those parameters ever change.
const HTREE_V2_VERSION: u8 = 1;

/// PBKDF2 iteration count for the LEGACY reader. Matches the original Electron
/// implementation and is retained ONLY so existing v1 `.htree` files still
/// import. New exports use Argon2id (see `derive_key_argon2`).
const PBKDF2_ITERATIONS: u32 = 100_000;

/// Argon2id parameters for v2 exports (version 1): 64 MiB memory, 3 passes,
/// 1 lane — comfortably above OWASP 2023 minimums for an interactive, one-shot
/// export/import of a portable secret file.
const ARGON2_M_COST_KIB: u32 = 65_536;
const ARGON2_T_COST: u32 = 3;
const ARGON2_P_COST: u32 = 1;

/// AES-256 key length in bytes.
const KEY_LEN: usize = 32;

/// Salt length in bytes.
const SALT_LEN: usize = 16;

/// AES-GCM nonce (IV) length in bytes.
const NONCE_LEN: usize = 12;

/// AES-GCM authentication tag length in bytes.
const TAG_LEN: usize = 16;

/// Maximum number of host tree items that can be exported.
const MAX_ITEMS: usize = 50_000;

/// Maximum password length.
const MAX_PASSWORD_LEN: usize = 10_000;

/// Shortest export password accepted when the file carries logins. The file is
/// then the only thing protecting them, so a one-letter password is refused.
/// Must match `EXPORT_SECRETS_MIN_PASSWORD` in `utils/htreeFormat.ts`.
const MIN_SECRET_EXPORT_PASSWORD_CHARS: usize = 8;

/// Secret fields of a credential set (ADR-027). Must match `SECRET_FIELDS` in
/// `hooks/useCredentialSets.ts`.
const SET_SECRET_FIELDS: [&str; 3] = ["username", "password", "enablePassword"];

/// Legacy (v1) header size: MAGIC + SALT + NONCE + TAG.
const HEADER_SIZE: usize = MAGIC.len() + SALT_LEN + NONCE_LEN + TAG_LEN;

/// v2 header size: MAGIC_V2 + VERSION(1) + SALT + NONCE + TAG.
const HEADER_SIZE_V2: usize = MAGIC_V2.len() + 1 + SALT_LEN + NONCE_LEN + TAG_LEN;

/// Crypto output: (salt, nonce, ciphertext_with_tag).
type CryptoPayload = (Vec<u8>, Vec<u8>, Vec<u8>);

/// A parsed .htree payload with its detected format:
/// (format, salt, nonce, ciphertext_with_tag).
type ParsedPayload = (HtreeFormat, Vec<u8>, Vec<u8>, Vec<u8>);

/// Which key-derivation scheme a parsed .htree payload uses.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum HtreeFormat {
    /// Legacy v1: PBKDF2-HMAC-SHA256 (MAGIC = "HOTTY").
    LegacyPbkdf2,
    /// v2: Argon2id (MAGIC = "HTRE2").
    Argon2idV1,
}

// ---------------------------------------------------------------------------
// Managed state — server-side import path
// ---------------------------------------------------------------------------

/// Holds the file path selected by `select_import_file`, consumed by the
/// first `decrypt_import_file` that opens it (a wrong password leaves it).  Stored server-side so the renderer can never
/// supply an arbitrary path.
pub struct ImportPathState {
    inner: Arc<Mutex<Option<String>>>,
}

impl Default for ImportPathState {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
        }
    }
}

impl ImportPathState {
    pub fn new() -> Self {
        Self::default()
    }
}

// ---------------------------------------------------------------------------
// Result types
// ---------------------------------------------------------------------------

/// What `decrypt_import_file` hands the renderer.
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    /// The host-tree JSON, every secret DPAPI-encrypted for this PC.
    pub data: String,
    /// Logins (host entries or sets) with a secret this PC cannot read (a file written by an
    /// older HoTTY on another PC carries the other PC's DPAPI blobs). They are
    /// dropped, so the user re-enters them instead of seeing ciphertext.
    pub unreadable: usize,
}

#[derive(Debug, Serialize)]
pub struct ExportResult {
    pub success: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

// ---------------------------------------------------------------------------
// Crypto helpers
// ---------------------------------------------------------------------------

/// Derive a 256-bit key from a password and salt using PBKDF2-HMAC-SHA256.
/// LEGACY: used only to read v1 `.htree` files. New exports use Argon2id.
fn derive_key(password: &str, salt: &[u8]) -> [u8; KEY_LEN] {
    let mut key = [0u8; KEY_LEN];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, PBKDF2_ITERATIONS, &mut key);
    key
}

/// Derive a 256-bit key from a password and salt using Argon2id (memory-hard).
/// Used for all v2 `.htree` exports/imports.
fn derive_key_argon2(password: &str, salt: &[u8]) -> Result<[u8; KEY_LEN], String> {
    let params = Params::new(
        ARGON2_M_COST_KIB,
        ARGON2_T_COST,
        ARGON2_P_COST,
        Some(KEY_LEN),
    )
    .map_err(|e| format!("argon2 params invalid: {e}"))?;
    let argon = Argon2::new(Algorithm::Argon2id, Version::V0x13, params);
    let mut key = [0u8; KEY_LEN];
    argon
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| format!("argon2 key derivation failed: {e}"))?;
    Ok(key)
}

/// AES-256-GCM encrypt with a precomputed key. Generates a fresh random nonce.
/// Returns `(nonce, ciphertext_with_tag)`.
fn aes_gcm_encrypt(key: &[u8; KEY_LEN], plaintext: &[u8]) -> Result<(Vec<u8>, Vec<u8>), String> {
    let mut nonce_bytes = vec![0u8; NONCE_LEN];
    rand::thread_rng().fill_bytes(&mut nonce_bytes);

    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("cipher init failed: {e}"))?;
    let nonce =
        Nonce::try_from(&nonce_bytes[..]).map_err(|_| "invalid nonce length".to_string())?;
    let ciphertext = cipher
        .encrypt(&nonce, plaintext)
        .map_err(|e| format!("encryption failed: {e}"))?;
    // aes-gcm appends the 16-byte tag to the ciphertext automatically.
    Ok((nonce_bytes, ciphertext))
}

/// AES-256-GCM decrypt with a precomputed key.
fn aes_gcm_decrypt(
    key: &[u8; KEY_LEN],
    nonce_bytes: &[u8],
    ciphertext_with_tag: &[u8],
) -> Result<Vec<u8>, String> {
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|e| format!("cipher init failed: {e}"))?;
    let nonce = Nonce::try_from(nonce_bytes).map_err(|_| "invalid nonce length".to_string())?;
    cipher
        .decrypt(&nonce, ciphertext_with_tag)
        .map_err(|_| "decryption failed: wrong password or corrupted file".to_string())
}

/// Encrypt with an Argon2id-derived key (v2 path).
/// Returns `(salt, nonce, ciphertext_with_tag)`.
fn encrypt_aes256gcm_argon2(password: &str, plaintext: &[u8]) -> Result<CryptoPayload, String> {
    let mut salt = vec![0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    let key = derive_key_argon2(password, &salt)?;
    let (nonce, ciphertext) = aes_gcm_encrypt(&key, plaintext)?;
    Ok((salt, nonce, ciphertext))
}

/// Decrypt a v2 (Argon2id) payload.
fn decrypt_aes256gcm_argon2(
    password: &str,
    salt: &[u8],
    nonce_bytes: &[u8],
    ciphertext_with_tag: &[u8],
) -> Result<Vec<u8>, String> {
    let key = derive_key_argon2(password, salt)?;
    aes_gcm_decrypt(&key, nonce_bytes, ciphertext_with_tag)
}

/// Decrypt a legacy v1 (PBKDF2) payload.
fn decrypt_aes256gcm(
    password: &str,
    salt: &[u8],
    nonce_bytes: &[u8],
    ciphertext_with_tag: &[u8],
) -> Result<Vec<u8>, String> {
    let key = derive_key(password, salt);
    aes_gcm_decrypt(&key, nonce_bytes, ciphertext_with_tag)
}

/// Legacy v1 (PBKDF2) encryption — retained for round-trip tests of the legacy
/// reader. New exports use [`encrypt_aes256gcm_argon2`].
#[cfg(test)]
fn encrypt_aes256gcm(password: &str, plaintext: &[u8]) -> Result<CryptoPayload, String> {
    let mut salt = vec![0u8; SALT_LEN];
    rand::thread_rng().fill_bytes(&mut salt);
    let key = derive_key(password, &salt);
    let (nonce, ciphertext) = aes_gcm_encrypt(&key, plaintext)?;
    Ok((salt, nonce, ciphertext))
}

/// Build a v2 (Argon2id) .htree binary payload:
/// `[MAGIC_V2 5B][VERSION 1B][salt 16B][nonce 12B][tag 16B][encrypted_data]`
///
/// Note: the aes-gcm crate appends the 16-byte tag at the end of the ciphertext.
/// We extract those last 16 bytes and place the tag in the header to match the
/// established on-disk layout.
fn build_htree_payload_v2(salt: &[u8], nonce: &[u8], ciphertext_with_tag: &[u8]) -> Vec<u8> {
    let ct_len = ciphertext_with_tag.len();
    let tag = &ciphertext_with_tag[ct_len - TAG_LEN..];
    let encrypted = &ciphertext_with_tag[..ct_len - TAG_LEN];

    let mut payload = Vec::with_capacity(HEADER_SIZE_V2 + encrypted.len());
    payload.extend_from_slice(MAGIC_V2);
    payload.push(HTREE_V2_VERSION);
    payload.extend_from_slice(salt);
    payload.extend_from_slice(nonce);
    payload.extend_from_slice(tag);
    payload.extend_from_slice(encrypted);
    payload
}

/// Build a legacy v1 (PBKDF2) .htree binary payload:
/// `[MAGIC 5B][salt 16B][nonce 12B][tag 16B][encrypted_data]`
/// Retained for round-trip tests of the legacy reader; new exports use
/// [`build_htree_payload_v2`].
#[cfg(test)]
fn build_htree_payload(salt: &[u8], nonce: &[u8], ciphertext_with_tag: &[u8]) -> Vec<u8> {
    let ct_len = ciphertext_with_tag.len();
    let tag = &ciphertext_with_tag[ct_len - TAG_LEN..];
    let encrypted = &ciphertext_with_tag[..ct_len - TAG_LEN];

    let mut payload = Vec::with_capacity(HEADER_SIZE + encrypted.len());
    payload.extend_from_slice(MAGIC);
    payload.extend_from_slice(salt);
    payload.extend_from_slice(nonce);
    payload.extend_from_slice(tag);
    payload.extend_from_slice(encrypted);
    payload
}

/// Parse a .htree binary payload into `(format, salt, nonce, ciphertext_with_tag)`.
/// Detects the format from the magic number so legacy v1 (PBKDF2) files continue
/// to import while new files use the Argon2id v2 format. Reassembles the tag at
/// the end of the ciphertext for the aes-gcm crate.
fn parse_htree_payload(data: &[u8]) -> Result<ParsedPayload, String> {
    if data.len() < MAGIC.len() {
        return Err("file too small to be a valid .htree file".into());
    }

    let magic = &data[..MAGIC.len()];

    if magic == MAGIC {
        if data.len() < HEADER_SIZE {
            return Err("file too small to be a valid .htree file".into());
        }
        let offset = MAGIC.len();
        let salt = data[offset..offset + SALT_LEN].to_vec();
        let nonce = data[offset + SALT_LEN..offset + SALT_LEN + NONCE_LEN].to_vec();
        let tag = data[offset + SALT_LEN + NONCE_LEN..HEADER_SIZE].to_vec();
        let encrypted = &data[HEADER_SIZE..];

        let mut ciphertext_with_tag = Vec::with_capacity(encrypted.len() + TAG_LEN);
        ciphertext_with_tag.extend_from_slice(encrypted);
        ciphertext_with_tag.extend_from_slice(&tag);
        Ok((HtreeFormat::LegacyPbkdf2, salt, nonce, ciphertext_with_tag))
    } else if magic == MAGIC_V2 {
        if data.len() < HEADER_SIZE_V2 {
            return Err("file too small to be a valid .htree file".into());
        }
        let version = data[MAGIC_V2.len()];
        if version != HTREE_V2_VERSION {
            return Err(format!(
                "unsupported .htree v2 format version: {version} (this build supports {HTREE_V2_VERSION})"
            ));
        }
        let offset = MAGIC_V2.len() + 1;
        let salt = data[offset..offset + SALT_LEN].to_vec();
        let nonce = data[offset + SALT_LEN..offset + SALT_LEN + NONCE_LEN].to_vec();
        let tag = data[offset + SALT_LEN + NONCE_LEN..HEADER_SIZE_V2].to_vec();
        let encrypted = &data[HEADER_SIZE_V2..];

        let mut ciphertext_with_tag = Vec::with_capacity(encrypted.len() + TAG_LEN);
        ciphertext_with_tag.extend_from_slice(encrypted);
        ciphertext_with_tag.extend_from_slice(&tag);
        Ok((HtreeFormat::Argon2idV1, salt, nonce, ciphertext_with_tag))
    } else {
        Err("invalid file: missing HOTTY magic number".into())
    }
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

/// Export host tree data to an encrypted .htree file.
///
/// The `data` parameter is the JSON-serialized host tree array.
/// A native "Save" dialog lets the user choose the output path.
#[tauri::command]
pub async fn export_htree(
    app: tauri::AppHandle,
    data: String,
    password: String,
    include_secrets: bool,
) -> Result<ExportResult, String> {
    // Validate inputs
    if password.is_empty() || password.len() > MAX_PASSWORD_LEN {
        return Ok(ExportResult {
            success: false,
            error: Some("password must be 1–10,000 characters".into()),
        });
    }
    if include_secrets && password.chars().count() < MIN_SECRET_EXPORT_PASSWORD_CHARS {
        return Ok(ExportResult {
            success: false,
            error: Some(format!(
                "password must be at least {MIN_SECRET_EXPORT_PASSWORD_CHARS} characters when logins are included"
            )),
        });
    }

    // Validate data is a host tree (either shape) and within size limit
    let mut doc: serde_json::Value =
        serde_json::from_str(&data).map_err(|e| format!("invalid JSON data: {e}"))?;
    let item_count = htree_nodes_mut(&mut doc)?.len();
    if item_count > MAX_ITEMS {
        return Ok(ExportResult {
            success: false,
            error: Some(format!("too many items: {item_count} (max {MAX_ITEMS})")),
        });
    }

    // DPAPI blobs only open on this PC, so they are either opened here (the
    // export password then protects them) or left out. Plaintext stays in
    // this process.
    prepare_secrets_for_export(&mut doc, include_secrets)?;
    let body =
        serde_json::to_string(&doc).map_err(|e| format!("failed to serialise host tree: {e}"))?;

    // Encrypt (v2: Argon2id key derivation)
    let (salt, nonce, ciphertext) = encrypt_aes256gcm_argon2(&password, body.as_bytes())?;
    let payload = build_htree_payload_v2(&salt, &nonce, &ciphertext);

    // Show save dialog
    let file_path = app
        .dialog()
        .file()
        .add_filter("HoTTY Host Tree", &["htree"])
        .set_file_name("hosts.htree")
        .blocking_save_file();

    let path = match file_path {
        Some(p) => p,
        None => {
            return Ok(ExportResult {
                success: false,
                error: Some("export cancelled".into()),
            });
        }
    };

    // Write file
    let path_ref = path
        .as_path()
        .ok_or_else(|| "invalid export path".to_string())?;
    std::fs::write(path_ref, &payload).map_err(|e| humanize_fs_error("the export file", &e))?;

    Ok(ExportResult {
        success: true,
        error: None,
    })
}

/// Open a file dialog for the user to select a .htree file for import.
/// The selected path is stored server-side and consumed by `decrypt_import_file`.
///
/// Returns the path string (for display) or `null` if cancelled.
#[tauri::command]
pub async fn select_import_file(
    app: tauri::AppHandle,
    import_state: State<'_, ImportPathState>,
) -> Result<Option<String>, String> {
    let file_path = app
        .dialog()
        .file()
        .add_filter("HoTTY Host Tree", &["htree"])
        .blocking_pick_file();

    let path = match file_path {
        Some(p) => p,
        None => {
            *import_state.inner.lock().await = None;
            return Ok(None);
        }
    };

    let path_str = path
        .as_path()
        .ok_or_else(|| "invalid import path".to_string())?
        .to_string_lossy()
        .to_string();

    *import_state.inner.lock().await = Some(path_str.clone());
    Ok(Some(path_str))
}

/// Decrypt a previously selected .htree file using the given password.
///
/// Security: reads from the server-side stored path, not from the renderer.
/// The stored path is consumed once the file opens; a wrong password keeps it.
#[tauri::command]
pub async fn decrypt_import_file(
    import_state: State<'_, ImportPathState>,
    password: String,
) -> Result<ImportResult, String> {
    // Validate password
    if password.is_empty() || password.len() > MAX_PASSWORD_LEN {
        return Err("password must be 1–10,000 characters".into());
    }

    let plaintext = decrypt_selected_file(&import_state, &password).await?;

    // Parse as UTF-8 and validate JSON
    let json_str = String::from_utf8(plaintext).map_err(|_| "decrypted data is not valid UTF-8")?;

    // Validate it's a host tree (either shape)
    let mut doc: serde_json::Value =
        serde_json::from_str(&json_str).map_err(|e| format!("invalid host tree data: {e}"))?;

    // Plaintext logins (current exports) are sealed with this PC's DPAPI.
    // Every DPAPI blob in the file (older exports) is dropped and counted —
    // also one this PC could open: a crafted file could otherwise put this
    // PC's own ciphertext on a host that points at another server. For the
    // same reason the legacy-blob migration is not run on an import.
    let unreadable = seal_imported_secrets(&mut doc)?;

    let data =
        serde_json::to_string(&doc).map_err(|e| format!("failed to serialise host tree: {e}"))?;
    Ok(ImportResult { data, unreadable })
}

/// Read and decrypt the file `select_import_file` stored. The path is taken
/// (single use), except when the decrypt itself fails: a mistyped password
/// leaves the path in place, so the user can try again without picking the
/// same file once more. The renderer still never names the path.
async fn decrypt_selected_file(state: &ImportPathState, password: &str) -> Result<Vec<u8>, String> {
    let path_str = state
        .inner
        .lock()
        .await
        .take()
        .ok_or("no import file selected — call select_import_file first")?;

    let data = std::fs::read(&path_str).map_err(|e| humanize_fs_error("the import file", &e))?;

    // Parse header (format is detected from the magic number)
    let (format, salt, nonce, ciphertext_with_tag) = parse_htree_payload(&data)?;

    // Decrypt using the key-derivation scheme the file was written with.
    let result = match format {
        HtreeFormat::Argon2idV1 => {
            decrypt_aes256gcm_argon2(password, &salt, &nonce, &ciphertext_with_tag)
        }
        HtreeFormat::LegacyPbkdf2 => {
            decrypt_aes256gcm(password, &salt, &nonce, &ciphertext_with_tag)
        }
    };
    if result.is_err() {
        // Put it back unless another file was selected meanwhile.
        state.inner.lock().await.get_or_insert(path_str);
    }
    result
}

// ---------------------------------------------------------------------------
// Secrets across PCs
// ---------------------------------------------------------------------------

fn is_dpapi_value(v: &str) -> bool {
    v.starts_with("[SAFE]") || v.starts_with("[DPAPI]")
}

type JsonObject = serde_json::Map<String, serde_json::Value>;

/// Call `f` on every host entry object in `nodes`, depth first.
fn for_each_host_entry(
    nodes: &mut [serde_json::Value],
    f: &mut dyn FnMut(&mut JsonObject) -> Result<(), String>,
) -> Result<(), String> {
    for node in nodes.iter_mut() {
        if let Some(children) = node.get_mut("children").and_then(|c| c.as_array_mut()) {
            for_each_host_entry(children, f)?;
        }
        if node.get("type").and_then(|t| t.as_str()) != Some("host") {
            continue;
        }
        if let Some(entry) = node.get_mut("entry").and_then(|e| e.as_object_mut()) {
            f(entry)?;
        }
    }
    Ok(())
}

/// Secret fields of the SNMP settings a host entry or a credential set may
/// carry, in their `snmp` object. Must match `SNMP_SECRET_FIELDS` in
/// `utils/hostSnmp.ts`.
const SNMP_SECRET_FIELDS: [&str; 3] = ["community", "authPassword", "privPassword"];

/// The `snmp` object of a host entry or a credential set, if it has one.
fn snmp_obj(obj: &mut JsonObject) -> Option<&mut JsonObject> {
    obj.get_mut("snmp").and_then(|v| v.as_object_mut())
}

/// The credential sets of a version-2 body (empty for a bare array).
fn htree_sets_mut(doc: &mut serde_json::Value) -> Option<&mut Vec<serde_json::Value>> {
    doc.as_object_mut()?
        .get_mut("credentialSets")?
        .as_array_mut()
}

/// Open each DPAPI secret in `fields` to plaintext (`include`), or remove
/// every secret field (`!include`). A blob this PC cannot open is removed:
/// shipping it would only reach the other PC as unreadable ciphertext.
fn open_fields(
    obj: &mut serde_json::Map<String, serde_json::Value>,
    fields: &[&str],
    include: bool,
) {
    for field in fields {
        if !include {
            obj.remove(*field);
            continue;
        }
        let Some(current) = obj.get(*field).and_then(|v| v.as_str()) else {
            continue;
        };
        if !is_dpapi_value(current) {
            continue; // already plaintext (an edit not yet re-read from storage)
        }
        match decrypt_string(current) {
            Ok(plain) => {
                obj.insert(field.to_string(), serde_json::Value::String(plain));
            }
            Err(e) => {
                log::warn!("htree export: could not open {field}, leaving it out: {e}");
                obj.remove(*field);
            }
        }
    }
}

/// Make an export body portable: secrets either as plaintext (the export
/// password protects the whole file) or not there at all. Without secrets the
/// credential sets go too, and hosts stop naming them.
fn prepare_secrets_for_export(doc: &mut serde_json::Value, include: bool) -> Result<(), String> {
    // Legacy blob shapes first, so `decrypt_string` can open them.
    for node in htree_nodes_mut(doc)?.iter_mut() {
        migrate_credentials(node);
    }
    for_each_host_entry(htree_nodes_mut(doc)?, &mut |entry| {
        open_fields(entry, &CREDENTIAL_FIELDS, include);
        if !include {
            entry.remove("credentialId");
        }
        if let Some(snmp) = snmp_obj(entry) {
            open_fields(snmp, &SNMP_SECRET_FIELDS, include);
            if !include {
                snmp.remove("credentialId");
            }
        }
        Ok(())
    })?;
    if let Some(sets) = htree_sets_mut(doc) {
        if include {
            for set in sets.iter_mut() {
                if let Some(obj) = set.as_object_mut() {
                    open_fields(obj, &SET_SECRET_FIELDS, true);
                    if let Some(snmp) = snmp_obj(obj) {
                        open_fields(snmp, &SNMP_SECRET_FIELDS, true);
                    }
                }
            }
        } else {
            sets.clear();
        }
    }
    Ok(())
}

/// Seal one imported login (a host entry or a credential set) for this PC.
/// Plaintext is DPAPI-encrypted; any DPAPI blob is removed, even one this PC
/// opens, because a file must never be able to aim this PC's stored secrets
/// at a host of its choosing. Adds one to `unreadable` when anything was removed, so the
/// count is of logins, not fields. Fails closed: if DPAPI cannot encrypt, the
/// import stops rather than pass plaintext on.
fn seal_fields(
    obj: &mut serde_json::Map<String, serde_json::Value>,
    fields: &[&str],
    unreadable: &mut usize,
) -> Result<(), String> {
    let mut dropped = false;
    for field in fields {
        let Some(current) = obj.get(*field).and_then(|v| v.as_str()) else {
            continue;
        };
        if current.is_empty() {
            continue;
        }
        if is_dpapi_value(current) {
            obj.remove(*field);
            dropped = true;
            continue;
        }
        let sealed = encrypt_string(current)
            .map_err(|e| format!("could not encrypt an imported {field}: {e}"))?;
        obj.insert(field.to_string(), serde_json::Value::String(sealed));
    }
    if dropped {
        *unreadable += 1;
    }
    Ok(())
}

/// Seal every secret of an imported body for this PC. Returns how many logins
/// lost a field because the file carried it as a DPAPI blob.
fn seal_imported_secrets(doc: &mut serde_json::Value) -> Result<usize, String> {
    let mut unreadable = 0usize;
    for_each_host_entry(htree_nodes_mut(doc)?, &mut |entry| {
        seal_fields(entry, &CREDENTIAL_FIELDS, &mut unreadable)?;
        if let Some(snmp) = snmp_obj(entry) {
            seal_fields(snmp, &SNMP_SECRET_FIELDS, &mut unreadable)?;
        }
        Ok(())
    })?;
    if let Some(sets) = htree_sets_mut(doc) {
        for set in sets.iter_mut() {
            if let Some(obj) = set.as_object_mut() {
                seal_fields(obj, &SET_SECRET_FIELDS, &mut unreadable)?;
                if let Some(snmp) = snmp_obj(obj) {
                    seal_fields(snmp, &SNMP_SECRET_FIELDS, &mut unreadable)?;
                }
            }
        }
    }
    Ok(unreadable)
}

/// The host-tree nodes inside an `.htree` JSON body: the body itself when it is
/// a bare array (version 1), or the `nodes` array of a version-2 object, which
/// also carries the credential sets those hosts use (ADR-027).
fn htree_nodes_mut(doc: &mut serde_json::Value) -> Result<&mut Vec<serde_json::Value>, String> {
    match doc {
        serde_json::Value::Array(nodes) => Ok(nodes),
        serde_json::Value::Object(map) => match map.get_mut("nodes") {
            Some(serde_json::Value::Array(nodes)) => Ok(nodes),
            _ => Err("invalid host tree data: no nodes".into()),
        },
        _ => Err("invalid host tree data: expected an array or an object".into()),
    }
}

/// Migrate v1 (Electron `safeStorage`) credentials in a host-tree JSON string to
/// v2 (Rust DPAPI) format in place. Idempotent: v2 blobs and plaintext pass
/// through untouched. Plaintext never crosses IPC — the renderer only sees the
/// re-encrypted v2 ciphertext.
#[tauri::command]
pub fn migrate_host_tree_credentials(tree_json: String) -> Result<String, String> {
    let mut tree: Vec<serde_json::Value> =
        serde_json::from_str(&tree_json).map_err(|e| format!("invalid host tree JSON: {e}"))?;

    for node in tree.iter_mut() {
        migrate_credentials(node);
    }

    serde_json::to_string(&tree).map_err(|e| format!("failed to serialise host tree: {e}"))
}

/// Host-entry fields that hold a DPAPI-encrypted secret. Must match what
/// `useHostManager.encryptTree` encrypts on the frontend.
const CREDENTIAL_FIELDS: [&str; 4] = [
    "username",
    "password",
    "privateKeyPassphrase",
    "enablePassword",
];

/// Walk a host-tree node and upgrade every encrypted credential field on each
/// host entry to the current format (`[SAFE]` + base64(entropy-bound DPAPI blob
/// framed with `HOTTY_MARKER`)). Two legacy shapes are upgraded:
///
/// 1. **v1 Electron** — `[SAFE]` + base64(`v10` + DPAPI-blob).
/// 2. **Pre-entropy v2** — `[SAFE]` + base64(DPAPI-blob) with no entropy and no
///    marker, written by Rust dev builds before v2.0.0 (2026-05-10). These are
///    rejected by `decrypt_string`, so upgrading them here is what lets the IPC
///    decrypt path stay entropy-only without stranding anyone's credentials.
///
/// Fields that already decrypt under the current scheme are left untouched
/// (making this idempotent). Fields that can't be decoded under any scheme are
/// left as-is so the user can re-enter them manually.
///
/// The field list must stay in sync with what the frontend encrypts in
/// `useHostManager.encryptTree` — see [`CREDENTIAL_FIELDS`].
fn migrate_credentials(node: &mut serde_json::Value) {
    // Recurse into child folders first.
    if let Some(children) = node.get_mut("children").and_then(|c| c.as_array_mut()) {
        for child in children.iter_mut() {
            migrate_credentials(child);
        }
    }

    let is_host = node
        .get("type")
        .and_then(|t| t.as_str())
        .map(|t| t == "host")
        .unwrap_or(false);
    if !is_host {
        return;
    }

    let Some(entry) = node.get_mut("entry").and_then(|e| e.as_object_mut()) else {
        return;
    };

    for field in CREDENTIAL_FIELDS {
        let Some(current) = entry.get(field).and_then(|v| v.as_str()) else {
            continue;
        };
        if !current.starts_with("[SAFE]") && !current.starts_with("[DPAPI]") {
            continue;
        }

        // Already entropy-bound? Leave it alone (keeps this idempotent).
        if decrypt_string(current).is_ok() {
            continue;
        }

        // Try the pre-entropy v2 shape first, then the v1 Electron shape. Both
        // resolve to plaintext we immediately re-encrypt with entropy; the
        // plaintext never leaves this process.
        let recovered = decrypt_string_allow_legacy(current)
            .ok()
            // `decrypt_string_allow_legacy` passes unprefixed input straight
            // through, so guard against "recovering" the ciphertext itself.
            .filter(|plain| plain != current)
            .or_else(|| match decrypt_v1_safe_string(current) {
                Ok(plain) => Some(plain),
                Err(e) => {
                    log::warn!("htree migration: could not decode legacy {field}: {e}");
                    None
                }
            });

        let Some(plain) = recovered else { continue };
        match encrypt_string(&plain) {
            Ok(upgraded) => {
                entry.insert(field.to_string(), serde_json::Value::String(upgraded));
            }
            Err(e) => {
                log::warn!("htree migration: re-encrypt of upgraded {field} failed: {e}");
            }
        }
    }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn derive_key_is_deterministic() {
        let salt = b"0123456789abcdef";
        let k1 = derive_key("password", salt);
        let k2 = derive_key("password", salt);
        assert_eq!(k1, k2);
    }

    /// Pins the legacy v1 KDF to a value computed outside this crate (Python's
    /// `hashlib.pbkdf2_hmac('sha256', …, 100_000, 32)`), so a `pbkdf2` / `sha2`
    /// bump that changed the output would fail here instead of silently
    /// breaking the import of old `.htree` files.
    #[test]
    fn derive_key_matches_reference_pbkdf2() {
        let key = derive_key("correct horse", b"0123456789abcdef");
        let hex: String = key.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex,
            "598115575ba5d2a06dee21a7385a6ae51987d1a385be638a4e5500827f665983"
        );
    }

    /// RFC 9106 §5.3 Argon2id test vector. `derive_key_argon2` uses the same
    /// algorithm and version with fixed parameters, so this catches an
    /// `argon2` bump that changed the algorithm's output.
    #[test]
    fn argon2id_matches_rfc9106_vector() {
        let params = argon2::ParamsBuilder::new()
            .m_cost(32)
            .t_cost(3)
            .p_cost(4)
            .output_len(32)
            .data(argon2::AssociatedData::new(&[4u8; 12]).unwrap())
            .build()
            .unwrap();
        let argon = Argon2::new_with_secret(&[3u8; 8], Algorithm::Argon2id, Version::V0x13, params)
            .unwrap();
        let mut out = [0u8; 32];
        argon
            .hash_password_into_with_memory(
                &[1u8; 32],
                &[2u8; 16],
                &mut out,
                &mut vec![argon2::Block::default(); 32],
            )
            .unwrap();
        let hex: String = out.iter().map(|b| format!("{b:02x}")).collect();
        assert_eq!(
            hex,
            "0d640df58d78766c08c037a34a8b53c9d01ef0452d75b65eb52520e96b01e659"
        );
    }

    #[test]
    fn aes_gcm_decrypt_rejects_wrong_nonce_length() {
        let key = [7u8; KEY_LEN];
        let (nonce, ciphertext) = aes_gcm_encrypt(&key, b"payload").unwrap();
        assert_eq!(
            aes_gcm_decrypt(&key, &nonce, &ciphertext).unwrap(),
            b"payload"
        );
        // A short nonce is an error, not a panic.
        assert!(aes_gcm_decrypt(&key, &nonce[..NONCE_LEN - 1], &ciphertext).is_err());
    }

    #[test]
    fn derive_key_differs_with_different_passwords() {
        let salt = b"0123456789abcdef";
        let k1 = derive_key("alpha", salt);
        let k2 = derive_key("bravo", salt);
        assert_ne!(k1, k2);
    }

    #[test]
    fn derive_key_differs_with_different_salts() {
        let k1 = derive_key("password", b"salt_one________");
        let k2 = derive_key("password", b"salt_two________");
        assert_ne!(k1, k2);
    }

    #[test]
    fn encrypt_decrypt_roundtrip() {
        let plaintext = b"hello, host tree!";
        let password = "test-password-123";

        let (salt, nonce, ciphertext) = encrypt_aes256gcm(password, plaintext).unwrap();
        let decrypted = decrypt_aes256gcm(password, &salt, &nonce, &ciphertext).unwrap();

        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn wrong_password_fails() {
        let plaintext = b"secret data";
        let (salt, nonce, ciphertext) = encrypt_aes256gcm("correct", plaintext).unwrap();
        let result = decrypt_aes256gcm("wrong", &salt, &nonce, &ciphertext);
        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("wrong password or corrupted file"));
    }

    #[test]
    fn htree_payload_roundtrip() {
        let plaintext = br#"[{"id":"1","type":"folder","name":"Test"}]"#;
        let password = "export-password";

        let (salt, nonce, ciphertext) = encrypt_aes256gcm(password, plaintext).unwrap();
        let payload = build_htree_payload(&salt, &nonce, &ciphertext);

        // Verify magic
        assert_eq!(&payload[..5], b"HOTTY");

        // Verify total size: header + encrypted data (without tag since tag is in header)
        let ct_len = ciphertext.len() - TAG_LEN;
        assert_eq!(payload.len(), HEADER_SIZE + ct_len);

        // Parse back
        let (fmt, parsed_salt, parsed_nonce, parsed_ct) = parse_htree_payload(&payload).unwrap();
        assert_eq!(fmt, HtreeFormat::LegacyPbkdf2);
        assert_eq!(parsed_salt, salt);
        assert_eq!(parsed_nonce, nonce);
        assert_eq!(parsed_ct, ciphertext);

        // Decrypt from parsed
        let decrypted =
            decrypt_aes256gcm(password, &parsed_salt, &parsed_nonce, &parsed_ct).unwrap();
        assert_eq!(decrypted, plaintext);
    }

    #[test]
    fn parse_htree_rejects_too_small() {
        // Correct magic but truncated before the full header → "too small".
        let mut data = MAGIC.to_vec();
        data.extend_from_slice(&[0u8; 5]);
        let result = parse_htree_payload(&data);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("too small"));
    }

    #[test]
    fn parse_htree_rejects_bad_magic() {
        let mut data = vec![0u8; HEADER_SIZE + 10];
        data[..5].copy_from_slice(b"WRONG");
        let result = parse_htree_payload(&data);
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("magic number"));
    }

    #[test]
    fn build_htree_payload_format() {
        let salt = vec![1u8; SALT_LEN];
        let nonce = vec![2u8; NONCE_LEN];
        // Simulate ciphertext (10 bytes) + tag (16 bytes)
        let mut ct_with_tag = vec![3u8; 10];
        ct_with_tag.extend_from_slice(&[4u8; TAG_LEN]);

        let payload = build_htree_payload(&salt, &nonce, &ct_with_tag);

        // Check layout
        assert_eq!(&payload[0..5], b"HOTTY");
        assert_eq!(&payload[5..21], &[1u8; SALT_LEN]);
        assert_eq!(&payload[21..33], &[2u8; NONCE_LEN]);
        assert_eq!(&payload[33..49], &[4u8; TAG_LEN]); // tag
        assert_eq!(&payload[49..59], &[3u8; 10]); // encrypted data
    }

    #[test]
    fn argon2_key_derivation_is_deterministic_and_salt_sensitive() {
        let salt = b"0123456789abcdef";
        let k1 = derive_key_argon2("password", salt).unwrap();
        let k2 = derive_key_argon2("password", salt).unwrap();
        assert_eq!(k1, k2);
        let k3 = derive_key_argon2("password", b"fedcba9876543210").unwrap();
        assert_ne!(k1, k3);
        let k4 = derive_key_argon2("different", salt).unwrap();
        assert_ne!(k1, k4);
    }

    #[test]
    fn v2_payload_roundtrip() {
        let plaintext = br#"[{"id":"1","type":"host","name":"Srv"}]"#;
        let password = "v2-export-password";

        let (salt, nonce, ct) = encrypt_aes256gcm_argon2(password, plaintext).unwrap();
        let payload = build_htree_payload_v2(&salt, &nonce, &ct);

        // Magic + version header.
        assert_eq!(&payload[..5], b"HTRE2");
        assert_eq!(payload[5], HTREE_V2_VERSION);
        let ct_len = ct.len() - TAG_LEN;
        assert_eq!(payload.len(), HEADER_SIZE_V2 + ct_len);

        let (fmt, s, n, c) = parse_htree_payload(&payload).unwrap();
        assert_eq!(fmt, HtreeFormat::Argon2idV1);
        let dec = decrypt_aes256gcm_argon2(password, &s, &n, &c).unwrap();
        assert_eq!(dec, plaintext);
    }

    #[test]
    fn v2_wrong_password_fails() {
        let (salt, nonce, ct) = encrypt_aes256gcm_argon2("correct", b"secret data").unwrap();
        let result = decrypt_aes256gcm_argon2("wrong", &salt, &nonce, &ct);
        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("wrong password or corrupted file"));
    }

    #[test]
    fn parse_rejects_unknown_v2_version() {
        let (salt, nonce, ct) = encrypt_aes256gcm_argon2("p", b"[]").unwrap();
        let mut payload = build_htree_payload_v2(&salt, &nonce, &ct);
        payload[MAGIC_V2.len()] = 0xFF; // corrupt version byte
        let result = parse_htree_payload(&payload);
        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("unsupported .htree v2 format version"));
    }

    #[test]
    fn legacy_payload_still_parses_and_decrypts() {
        // A file written in the old PBKDF2 format must remain importable.
        let plaintext = b"[]";
        let password = "legacy-pw";
        let (salt, nonce, ct) = encrypt_aes256gcm(password, plaintext).unwrap();
        let payload = build_htree_payload(&salt, &nonce, &ct);

        let (fmt, s, n, c) = parse_htree_payload(&payload).unwrap();
        assert_eq!(fmt, HtreeFormat::LegacyPbkdf2);
        let dec = decrypt_aes256gcm(password, &s, &n, &c).unwrap();
        assert_eq!(dec, plaintext);
    }

    #[test]
    fn empty_payload_encrypt_decrypt() {
        let plaintext = b"[]";
        let password = "p";
        let (salt, nonce, ct) = encrypt_aes256gcm(password, plaintext).unwrap();
        let payload = build_htree_payload(&salt, &nonce, &ct);
        let (_f, s, n, c) = parse_htree_payload(&payload).unwrap();
        let dec = decrypt_aes256gcm(password, &s, &n, &c).unwrap();
        assert_eq!(dec, plaintext);
    }

    #[test]
    fn large_data_encrypt_decrypt() {
        // ~100KB of JSON data
        let item = r#"{"id":"abc","type":"host","name":"Server"}"#;
        let items: Vec<&str> = (0..1000).map(|_| item).collect();
        let json = format!("[{}]", items.join(","));

        let (salt, nonce, ct) = encrypt_aes256gcm("big-password", json.as_bytes()).unwrap();
        let payload = build_htree_payload(&salt, &nonce, &ct);
        let (_f, s, n, c) = parse_htree_payload(&payload).unwrap();
        let dec = decrypt_aes256gcm("big-password", &s, &n, &c).unwrap();
        assert_eq!(dec, json.as_bytes());
    }

    #[test]
    fn import_path_state_starts_empty() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let state = ImportPathState::new();
        rt.block_on(async {
            assert!(state.inner.lock().await.is_none());
        });
    }

    #[cfg(windows)]
    fn make_v1_test_blob(plain: &str) -> String {
        use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
        // Real v1 Electron safeStorage: [SAFE] + base64("v10" + DPAPI(plain))
        // where DPAPI was called WITHOUT app entropy and the plaintext had no
        // HoTTY marker. We use crypt_protect_raw with no entropy to faithfully
        // reproduce that on-disk shape.
        let dpapi_bytes =
            crate::services::dpapi::crypt_protect_raw(plain.as_bytes(), None).unwrap();
        let mut v10 = b"v10".to_vec();
        v10.extend_from_slice(&dpapi_bytes);
        format!("[SAFE]{}", BASE64.encode(&v10))
    }

    #[test]
    fn migrate_credentials_upgrades_v1_safe_blobs() {
        if !cfg!(windows) {
            return;
        }

        let make_v1 = make_v1_test_blob;

        let mut node = serde_json::json!({
            "id": "1",
            "type": "host",
            "name": "Server",
            "entry": {
                "username": make_v1("alice"),
                "password": make_v1("hunter2"),
            }
        });

        migrate_credentials(&mut node);

        let entry = node.get("entry").and_then(|e| e.as_object()).unwrap();
        let u = entry.get("username").and_then(|v| v.as_str()).unwrap();
        let p = entry.get("password").and_then(|v| v.as_str()).unwrap();

        // Migrated values are v2 [SAFE] and decrypt under the v2 path.
        assert!(u.starts_with("[SAFE]"));
        assert!(p.starts_with("[SAFE]"));
        assert_eq!(decrypt_string(u).unwrap(), "alice");
        assert_eq!(decrypt_string(p).unwrap(), "hunter2");
    }

    /// Pre-entropy v2 blobs (Rust dev builds before v2.0.0) are rejected by
    /// `decrypt_string`, so the migration must recover them via the legacy path
    /// and re-encrypt with entropy — otherwise the entropy-only IPC decrypt
    /// path would strand those credentials. Covers `privateKeyPassphrase` too,
    /// which the frontend encrypts but this migration used to skip.
    #[test]
    fn migrate_credentials_upgrades_pre_entropy_blobs() {
        if !cfg!(windows) {
            return;
        }

        let legacy = |plain: &str| {
            let raw = crate::services::dpapi::test_support::legacy_no_entropy_blob(plain);
            assert!(
                decrypt_string(&raw).is_err(),
                "fixture must be un-decryptable under the strict path"
            );
            raw
        };

        let mut node = serde_json::json!({
            "id": "1",
            "type": "host",
            "name": "Server",
            "entry": {
                "username": legacy("alice"),
                "password": legacy("hunter2"),
                "privateKeyPassphrase": legacy("key-pass"),
                "enablePassword": legacy("enable-pass"),
            }
        });

        migrate_credentials(&mut node);

        let entry = node.get("entry").and_then(|e| e.as_object()).unwrap();
        for (field, expected) in [
            ("username", "alice"),
            ("password", "hunter2"),
            ("privateKeyPassphrase", "key-pass"),
            ("enablePassword", "enable-pass"),
        ] {
            let got = entry.get(field).and_then(|v| v.as_str()).unwrap();
            assert!(got.starts_with("[SAFE]"));
            assert_eq!(
                decrypt_string(got).unwrap(),
                expected,
                "{field} must now decrypt under the entropy-bound path"
            );
        }
    }

    #[test]
    fn migrate_credentials_leaves_v2_blobs_untouched() {
        if !cfg!(windows) {
            return;
        }

        let v2_user = encrypt_string("bob").unwrap();
        let v2_pass = encrypt_string("s3cret").unwrap();

        let mut node = serde_json::json!({
            "id": "1",
            "type": "host",
            "name": "Server",
            "entry": {
                "username": v2_user.clone(),
                "password": v2_pass.clone(),
            }
        });

        migrate_credentials(&mut node);

        let entry = node.get("entry").and_then(|e| e.as_object()).unwrap();
        assert_eq!(
            entry.get("username").and_then(|v| v.as_str()).unwrap(),
            v2_user
        );
        assert_eq!(
            entry.get("password").and_then(|v| v.as_str()).unwrap(),
            v2_pass
        );
    }

    #[test]
    fn migrate_credentials_recurses_into_folders() {
        if !cfg!(windows) {
            return;
        }

        let v1 = make_v1_test_blob("nested-user");

        let mut root = serde_json::json!({
            "id": "f1",
            "type": "folder",
            "name": "Folder",
            "children": [{
                "id": "h1",
                "type": "host",
                "name": "Inner",
                "entry": { "username": v1, "password": "" }
            }]
        });

        migrate_credentials(&mut root);

        let inner_user = root
            .pointer("/children/0/entry/username")
            .and_then(|v| v.as_str())
            .unwrap();
        assert_eq!(decrypt_string(inner_user).unwrap(), "nested-user");
    }

    #[test]
    fn migrate_host_tree_credentials_migrates_v1_blobs() {
        if !cfg!(windows) {
            return;
        }

        let make_v1 = make_v1_test_blob;

        let tree_json = serde_json::json!([
            {
                "id": "f1",
                "type": "folder",
                "name": "Folder",
                "children": [{
                    "id": "h1",
                    "type": "host",
                    "name": "Inner",
                    "entry": { "username": make_v1("alice"), "password": make_v1("hunter2") }
                }]
            },
            {
                "id": "h2",
                "type": "host",
                "name": "Top",
                "entry": { "username": make_v1("bob"), "password": "" }
            }
        ])
        .to_string();

        let migrated = migrate_host_tree_credentials(tree_json).unwrap();
        let parsed: serde_json::Value = serde_json::from_str(&migrated).unwrap();

        let inner_user = parsed
            .pointer("/0/children/0/entry/username")
            .and_then(|v| v.as_str())
            .unwrap();
        let inner_pass = parsed
            .pointer("/0/children/0/entry/password")
            .and_then(|v| v.as_str())
            .unwrap();
        let top_user = parsed
            .pointer("/1/entry/username")
            .and_then(|v| v.as_str())
            .unwrap();

        assert_eq!(decrypt_string(inner_user).unwrap(), "alice");
        assert_eq!(decrypt_string(inner_pass).unwrap(), "hunter2");
        assert_eq!(decrypt_string(top_user).unwrap(), "bob");
    }

    #[test]
    fn migrate_host_tree_credentials_idempotent_for_v2() {
        if !cfg!(windows) {
            return;
        }

        let v2_user = encrypt_string("carol").unwrap();
        let v2_pass = encrypt_string("p@ss").unwrap();

        let tree_json = serde_json::json!([{
            "id": "h1",
            "type": "host",
            "name": "Server",
            "entry": { "username": v2_user.clone(), "password": v2_pass.clone() }
        }])
        .to_string();

        let migrated = migrate_host_tree_credentials(tree_json.clone()).unwrap();
        // Functional equivalence: re-running migration must still decrypt to the same plaintexts.
        let parsed: serde_json::Value = serde_json::from_str(&migrated).unwrap();
        let u = parsed
            .pointer("/0/entry/username")
            .and_then(|v| v.as_str())
            .unwrap();
        let p = parsed
            .pointer("/0/entry/password")
            .and_then(|v| v.as_str())
            .unwrap();
        assert_eq!(decrypt_string(u).unwrap(), "carol");
        assert_eq!(decrypt_string(p).unwrap(), "p@ss");

        // Strict identity: v2 blobs are left untouched, so the JSON string is byte-equal.
        assert_eq!(migrated, tree_json);
    }

    #[test]
    fn migrate_host_tree_credentials_rejects_invalid_json() {
        let result = migrate_host_tree_credentials("not json at all".into());
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("invalid host tree JSON"));
    }

    #[test]
    fn htree_nodes_accepts_both_shapes() {
        let mut v1: serde_json::Value = serde_json::json!([{ "id": "a", "type": "folder" }]);
        assert_eq!(htree_nodes_mut(&mut v1).map(|n| n.len()), Ok(1));

        let mut v2: serde_json::Value = serde_json::json!({
            "format": "hotty-htree",
            "version": 2,
            "nodes": [{ "id": "a", "type": "folder" }, { "id": "b", "type": "folder" }],
            "credentialSets": [{ "id": "s", "name": "site-a" }]
        });
        assert_eq!(htree_nodes_mut(&mut v2).map(|n| n.len()), Ok(2));
    }

    #[test]
    fn htree_nodes_rejects_other_shapes() {
        let mut no_nodes: serde_json::Value = serde_json::json!({ "credentialSets": [] });
        assert!(htree_nodes_mut(&mut no_nodes).is_err());
        let mut scalar: serde_json::Value = serde_json::json!("nope");
        assert!(htree_nodes_mut(&mut scalar).is_err());
    }

    #[test]
    fn migrate_host_tree_credentials_handles_empty_array() {
        let migrated = migrate_host_tree_credentials("[]".into()).unwrap();
        assert_eq!(migrated, "[]");
    }

    #[test]
    fn import_path_state_set_and_take() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let state = ImportPathState::new();
        rt.block_on(async {
            *state.inner.lock().await = Some("/path/to/file.htree".into());
            let taken = state.inner.lock().await.take();
            assert_eq!(taken, Some("/path/to/file.htree".to_string()));
            // Second take returns None (single-use)
            assert!(state.inner.lock().await.is_none());
        });
    }

    #[test]
    fn a_wrong_import_password_keeps_the_file_selected() {
        let rt = tokio::runtime::Runtime::new().unwrap();
        let dir = std::env::temp_dir().join(format!("hotty-htree-retry-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("tree.htree");
        let (salt, nonce, ct) = encrypt_aes256gcm_argon2("right-password", b"[]").unwrap();
        std::fs::write(&path, build_htree_payload_v2(&salt, &nonce, &ct)).unwrap();
        let path_str = path.to_string_lossy().to_string();

        let state = ImportPathState::new();
        rt.block_on(async {
            *state.inner.lock().await = Some(path_str.clone());
            assert!(decrypt_selected_file(&state, "wrong-password")
                .await
                .is_err());
            assert_eq!(state.inner.lock().await.clone(), Some(path_str.clone()));
            let plain = decrypt_selected_file(&state, "right-password")
                .await
                .unwrap();
            assert_eq!(plain, b"[]");
            // Used up once it opened.
            assert!(state.inner.lock().await.is_none());
        });
        let _ = std::fs::remove_dir_all(&dir);
    }

    // -- Secrets across PCs ------------------------------------------------

    /// A DPAPI-shaped value that no PC can open — stands in for a blob
    /// written on another PC.
    const FOREIGN_BLOB: &str = "[SAFE]Zm9yZWlnbi1ibG9i";

    fn v2_doc(user: &str, pass: &str, set_pass: &str) -> serde_json::Value {
        serde_json::json!({
            "format": "hotty-htree",
            "version": 2,
            "nodes": [{
                "id": "f", "type": "folder", "name": "Site", "children": [{
                    "id": "h", "type": "host", "name": "sw-01",
                    "entry": {
                        "host": "192.0.2.10", "port": 22,
                        "username": user, "password": pass,
                        "credentialId": "set-1",
                    }
                }]
            }],
            "credentialSets": [{ "id": "set-1", "name": "ops", "username": "bob", "password": set_pass }]
        })
    }

    fn host_entry(doc: &serde_json::Value) -> &serde_json::Map<String, serde_json::Value> {
        doc["nodes"][0]["children"][0]["entry"].as_object().unwrap()
    }

    #[test]
    fn export_with_secrets_opens_dpapi_blobs() {
        let mut doc = v2_doc(
            &encrypt_string("alice").unwrap(),
            &encrypt_string("hunter2").unwrap(),
            &encrypt_string("s3t").unwrap(),
        );
        prepare_secrets_for_export(&mut doc, true).unwrap();
        let e = host_entry(&doc);
        assert_eq!(e["username"], "alice");
        assert_eq!(e["password"], "hunter2");
        assert_eq!(e["credentialId"], "set-1");
        assert_eq!(doc["credentialSets"][0]["password"], "s3t");
        assert_eq!(doc["credentialSets"][0]["username"], "bob"); // plaintext passes through
    }

    #[test]
    fn export_with_secrets_leaves_out_what_this_pc_cannot_open() {
        let mut doc = v2_doc(FOREIGN_BLOB, &encrypt_string("hunter2").unwrap(), "x");
        prepare_secrets_for_export(&mut doc, true).unwrap();
        let e = host_entry(&doc);
        assert!(e.get("username").is_none());
        assert_eq!(e["password"], "hunter2");
    }

    #[test]
    fn export_without_secrets_drops_logins_and_sets() {
        let mut doc = v2_doc(
            &encrypt_string("alice").unwrap(),
            &encrypt_string("hunter2").unwrap(),
            "s3t",
        );
        prepare_secrets_for_export(&mut doc, false).unwrap();
        let e = host_entry(&doc);
        for f in CREDENTIAL_FIELDS {
            assert!(e.get(f).is_none(), "{f} should be gone");
        }
        assert!(e.get("credentialId").is_none());
        assert_eq!(e["host"], "192.0.2.10");
        assert_eq!(e["port"], 22);
        assert!(doc["credentialSets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn import_seals_plaintext_and_drops_every_dpapi_blob() {
        let local = encrypt_string("would-be-sent").unwrap();
        let mut doc = v2_doc("alice", FOREIGN_BLOB, &local);
        let unreadable = seal_imported_secrets(&mut doc).unwrap();
        assert_eq!(unreadable, 2); // the host and the set
        let e = host_entry(&doc);
        let u = e["username"].as_str().unwrap();
        assert!(u.starts_with("[SAFE]"));
        assert_eq!(decrypt_string(u).unwrap(), "alice");
        assert!(e.get("password").is_none());
        let set = &doc["credentialSets"][0];
        // This PC's own blob is dropped too: a file may not carry it to a host.
        assert!(set.get("password").is_none());
        assert_eq!(
            decrypt_string(set["username"].as_str().unwrap()).unwrap(),
            "bob"
        );
    }

    #[test]
    fn import_counts_a_login_once_however_many_fields_were_dropped() {
        let mut doc = v2_doc(FOREIGN_BLOB, FOREIGN_BLOB, "s3t");
        assert_eq!(seal_imported_secrets(&mut doc).unwrap(), 1);
        let e = host_entry(&doc);
        assert!(e.get("username").is_none());
        assert!(e.get("password").is_none());
    }

    #[test]
    fn import_handles_a_bare_array_body() {
        let mut doc = serde_json::json!([
            { "id": "h", "type": "host", "name": "sw-01", "entry": { "username": "alice", "password": "" } }
        ]);
        assert_eq!(seal_imported_secrets(&mut doc).unwrap(), 0);
        let e = doc[0]["entry"].as_object().unwrap();
        assert_eq!(
            decrypt_string(e["username"].as_str().unwrap()).unwrap(),
            "alice"
        );
        assert_eq!(e["password"], ""); // empty stays empty
    }

    fn snmp_doc(community: &str, set_community: &str) -> serde_json::Value {
        serde_json::json!({
            "format": "hotty-htree",
            "version": 2,
            "nodes": [{
                "id": "h", "type": "host", "name": "sw-01",
                "entry": {
                    "host": "192.0.2.10", "port": 22,
                    "snmp": { "version": "v2c", "port": 161, "community": community, "credentialId": "set-2" },
                }
            }],
            "credentialSets": [{ "id": "set-2", "name": "ro", "snmp": { "version": "v2c", "community": set_community } }]
        })
    }

    #[test]
    fn export_opens_snmp_secrets_of_hosts_and_sets() {
        let mut doc = snmp_doc(
            &encrypt_string("pub-ro").unwrap(),
            &encrypt_string("set-ro").unwrap(),
        );
        prepare_secrets_for_export(&mut doc, true).unwrap();
        assert_eq!(doc["nodes"][0]["entry"]["snmp"]["community"], "pub-ro");
        assert_eq!(doc["nodes"][0]["entry"]["snmp"]["credentialId"], "set-2");
        assert_eq!(doc["credentialSets"][0]["snmp"]["community"], "set-ro");
    }

    #[test]
    fn export_without_secrets_drops_snmp_secrets_and_set_link() {
        let mut doc = snmp_doc(&encrypt_string("pub-ro").unwrap(), "set-ro");
        prepare_secrets_for_export(&mut doc, false).unwrap();
        let snmp = doc["nodes"][0]["entry"]["snmp"].as_object().unwrap();
        assert!(snmp.get("community").is_none());
        assert!(snmp.get("credentialId").is_none());
        assert_eq!(snmp["port"], 161); // the non-secret settings stay
        assert!(doc["credentialSets"].as_array().unwrap().is_empty());
    }

    #[test]
    fn import_seals_snmp_secrets_and_drops_their_blobs() {
        let mut doc = snmp_doc("pub-ro", FOREIGN_BLOB);
        assert_eq!(seal_imported_secrets(&mut doc).unwrap(), 1); // the set's community
        let c = doc["nodes"][0]["entry"]["snmp"]["community"]
            .as_str()
            .unwrap();
        assert_eq!(decrypt_string(c).unwrap(), "pub-ro");
        assert!(doc["credentialSets"][0]["snmp"].get("community").is_none());
    }

    #[test]
    fn export_then_import_round_trips_logins() {
        let mut doc = v2_doc(
            &encrypt_string("alice").unwrap(),
            &encrypt_string("hunter2").unwrap(),
            &encrypt_string("s3t").unwrap(),
        );
        prepare_secrets_for_export(&mut doc, true).unwrap();
        assert_eq!(seal_imported_secrets(&mut doc).unwrap(), 0);
        let e = host_entry(&doc);
        assert_eq!(
            decrypt_string(e["username"].as_str().unwrap()).unwrap(),
            "alice"
        );
        assert_eq!(
            decrypt_string(e["password"].as_str().unwrap()).unwrap(),
            "hunter2"
        );
        let set_pass = doc["credentialSets"][0]["password"].as_str().unwrap();
        assert_eq!(decrypt_string(set_pass).unwrap(), "s3t");
    }
}

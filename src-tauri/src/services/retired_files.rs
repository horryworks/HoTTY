//! Files left in the app data folder by features that no longer exist.
//!
//! v2.2 removed the built-in AI (ADR-029). Its five providers each kept their
//! credentials — API keys, OAuth tokens, a service-account key path — in a
//! DPAPI-encrypted file under the app data folder. Nothing reads them any more,
//! so they are deleted at startup rather than left on disk as unused secrets.

use std::path::Path;

/// The AI providers' credential files, by the names they were written under.
pub const RETIRED_AI_FILES: &[&str] = &[
    "openai_config.json",
    "anthropic_config.json",
    "gemini_token.json",
    "local_ai_config.json",
    "vertexai_config.json",
];

/// Delete every retired AI credential file in `app_data_dir`. Missing files are
/// the normal case after the first start and are skipped silently; any other
/// failure is logged and never stops the app from starting.
pub fn remove_retired_ai_files(app_data_dir: &Path) {
    for name in RETIRED_AI_FILES {
        let path = app_data_dir.join(name);
        match std::fs::remove_file(&path) {
            Ok(()) => log::info!("removed retired AI credential file {name}"),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => log::warn!("could not remove retired AI credential file {name}: {e}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> std::path::PathBuf {
        let dir = std::env::temp_dir().join(format!("hotty_retired_files_{name}"));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn removes_every_retired_file_and_nothing_else() {
        let dir = temp_dir("removes");
        for name in RETIRED_AI_FILES {
            std::fs::write(dir.join(name), b"ciphertext").unwrap();
        }
        // Files that still belong to live features must survive.
        std::fs::write(dir.join("netbox_token.bin"), b"keep").unwrap();
        std::fs::write(dir.join("approved_log_dirs.json"), b"keep").unwrap();

        remove_retired_ai_files(&dir);

        for name in RETIRED_AI_FILES {
            assert!(!dir.join(name).exists(), "{name} should be gone");
        }
        assert!(dir.join("netbox_token.bin").exists());
        assert!(dir.join("approved_log_dirs.json").exists());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn missing_files_are_not_an_error() {
        let dir = temp_dir("missing");
        remove_retired_ai_files(&dir);
        remove_retired_ai_files(&dir.join("does-not-exist"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}

//! Pane background image: copy the picked file into the app's own folder and
//! serve it from there through the `hottybg` URI scheme.
//!
//! This replaces Tauri's asset protocol. Its scope check resolves the requested
//! path (`is_symlink()` / `exists()`) BEFORE matching the glob, so even a narrow
//! scope still makes Windows open `\\host\share\x.png` over SMB and send the
//! user's NTLM hash — and any `http://asset.localhost/<path>` reference in the
//! webview could trigger it. Here the request can only name a file inside the
//! backgrounds folder by a strict file name; it never reaches a path the
//! request spelled out, so it never touches the network.

use std::path::{Path, PathBuf};

use rand::RngCore;
use thiserror::Error;

/// URI scheme the webview loads backgrounds from.
pub const SCHEME: &str = "hottybg";

/// Sub-folder of the app data dir that holds the one current background.
pub const DIR_NAME: &str = "backgrounds";

/// Largest image we copy. A wallpaper-sized photo is a few MB.
pub const MAX_BYTES: u64 = 20 * 1024 * 1024;

/// Extensions the picker offers, with the MIME type each one is served as.
const TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("bmp", "image/bmp"),
    ("webp", "image/webp"),
    ("ico", "image/x-icon"),
    ("svg", "image/svg+xml"),
];

/// Extensions for the file dialog's filter.
pub fn extensions() -> Vec<&'static str> {
    TYPES.iter().map(|(ext, _)| *ext).collect()
}

#[derive(Debug, Error)]
pub enum BackgroundError {
    #[error("This file type cannot be used as a background")]
    UnsupportedType,
    #[error("The image is larger than 20 MB")]
    TooLarge,
    #[error("{}", crate::services::session_service::humanize_fs_error("the image", .0))]
    Io(#[from] std::io::Error),
}

fn mime_for_ext(ext: &str) -> Option<&'static str> {
    TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}

fn lower_ext(path: &Path) -> Option<String> {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
}

/// The URL the webview uses for a stored background file.
pub fn url_for(name: &str) -> String {
    // On Windows (and Android) WebView2 reaches custom schemes as
    // `http://<scheme>.localhost/`; elsewhere as `<scheme>://localhost/`.
    if cfg!(windows) {
        format!("http://{SCHEME}.localhost/{name}")
    } else {
        format!("{SCHEME}://localhost/{name}")
    }
}

/// MIME type for a requested file name, or None when the name is not one this
/// module could have written: 32 lowercase hex characters, a dot, and a known
/// extension. Nothing else (no separators, no `..`, no drive, no UNC) passes.
pub fn served_type(name: &str) -> Option<&'static str> {
    let (stem, ext) = name.split_once('.')?;
    if stem.len() != 32
        || !stem
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
    {
        return None;
    }
    mime_for_ext(ext)
}

/// Copy `src` into `dir` under a fresh random name and remove any earlier
/// background, so only the current one stays on disk. Returns the new name.
///
/// `src` comes from the native file dialog, never from the webview.
pub fn import(src: &Path, dir: &Path) -> Result<String, BackgroundError> {
    let ext = lower_ext(src).ok_or(BackgroundError::UnsupportedType)?;
    if mime_for_ext(&ext).is_none() {
        return Err(BackgroundError::UnsupportedType);
    }
    if std::fs::metadata(src)?.len() > MAX_BYTES {
        return Err(BackgroundError::TooLarge);
    }
    let bytes = std::fs::read(src)?;
    if bytes.len() as u64 > MAX_BYTES {
        return Err(BackgroundError::TooLarge);
    }

    std::fs::create_dir_all(dir)?;
    let mut id = [0u8; 16];
    rand::thread_rng().fill_bytes(&mut id);
    let stem: String = id.iter().map(|b| format!("{b:02x}")).collect();
    let name = format!("{stem}.{ext}");
    std::fs::write(dir.join(&name), &bytes)?;

    // Best effort: an old file that cannot be removed only wastes space.
    if let Ok(entries) = std::fs::read_dir(dir) {
        for entry in entries.flatten() {
            if entry.file_name().to_str() != Some(name.as_str()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
    Ok(name)
}

/// The file a request path names inside `dir`, with its MIME type, or None.
/// `uri_path` is the URL path, e.g. `/0123…cdef.png`.
pub fn resolve(dir: &Path, uri_path: &str) -> Option<(PathBuf, &'static str)> {
    let name = uri_path.strip_prefix('/').unwrap_or(uri_path);
    let mime = served_type(name)?;
    Some((dir.join(name), mime))
}

#[cfg(test)]
mod tests {
    use super::*;

    const NAME: &str = "0123456789abcdef0123456789abcdef.png";

    fn temp_dir(tag: &str) -> PathBuf {
        let mut id = [0u8; 8];
        rand::thread_rng().fill_bytes(&mut id);
        let hex: String = id.iter().map(|b| format!("{b:02x}")).collect();
        std::env::temp_dir().join(format!("hotty-bg-test-{tag}-{hex}"))
    }

    #[test]
    fn served_type_accepts_only_names_import_writes() {
        assert_eq!(served_type(NAME), Some("image/png"));
        assert_eq!(
            served_type("0123456789abcdef0123456789abcdef.svg"),
            Some("image/svg+xml")
        );
        for bad in [
            "",
            "a.png",
            "0123456789ABCDEF0123456789ABCDEF.png",
            "0123456789abcdef0123456789abcdef.exe",
            "0123456789abcdef0123456789abcdef.png.png",
            "0123456789abcdef0123456789abcdef",
            "..\\0123456789abcdef0123456789abcd.png",
            "\\\\host\\share\\x.png",
            "%5C%5Chost%5Cs%5Ca.png",
            "C:\\Windows\\x.png",
            "../0123456789abcdef0123456789abcdef.png",
        ] {
            assert_eq!(served_type(bad), None, "{bad}");
        }
    }

    #[test]
    fn resolve_stays_inside_the_folder() {
        let dir = Path::new("bgdir");
        let (path, mime) = resolve(dir, &format!("/{NAME}")).unwrap();
        assert_eq!(path, dir.join(NAME));
        assert_eq!(mime, "image/png");
        assert!(resolve(dir, "/%5C%5Chost%5Cs%5Ca.png").is_none());
        assert!(resolve(dir, "/C:/Users/x.png").is_none());
        assert!(resolve(dir, "/").is_none());
    }

    #[test]
    fn url_uses_the_scheme_and_the_name() {
        let url = url_for(NAME);
        assert!(url.contains(SCHEME));
        assert!(url.ends_with(&format!("/{NAME}")));
    }

    #[test]
    fn import_copies_and_keeps_only_the_newest() {
        let src_dir = temp_dir("src");
        let dir = temp_dir("dst");
        std::fs::create_dir_all(&src_dir).unwrap();
        let src = src_dir.join("Photo.PNG");
        std::fs::write(&src, b"png-bytes").unwrap();

        let first = import(&src, &dir).unwrap();
        assert!(served_type(&first).is_some(), "{first}");
        assert!(first.ends_with(".png"));
        assert_eq!(std::fs::read(dir.join(&first)).unwrap(), b"png-bytes");

        let second = import(&src, &dir).unwrap();
        assert_ne!(first, second);
        assert!(!dir.join(&first).exists());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1);

        let _ = std::fs::remove_dir_all(&src_dir);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn import_refuses_other_types() {
        let src_dir = temp_dir("type");
        std::fs::create_dir_all(&src_dir).unwrap();
        let src = src_dir.join("notes.txt");
        std::fs::write(&src, b"x").unwrap();
        assert!(matches!(
            import(&src, &src_dir.join("out")),
            Err(BackgroundError::UnsupportedType)
        ));
        let _ = std::fs::remove_dir_all(&src_dir);
    }
}

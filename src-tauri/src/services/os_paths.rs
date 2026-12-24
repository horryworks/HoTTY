//! OS-specific filesystem path resolution, confined to a single module.
//!
//! Per the architecture Non-goal on cross-platform support, Windows-specific
//! path conventions (e.g. `%USERPROFILE%`) must be **isolated** in one
//! swappable module rather than scattered across the codebase. When Mac/Linux
//! support lands, the per-OS branches here are the single place to adjust.
//!
//! The public resolvers delegate to small, pure `#[cfg(...)]` helpers that take
//! the environment values as arguments, so the platform logic is unit-testable
//! without mutating process-wide environment variables.

use std::path::PathBuf;

/// Win32 `CREATE_NO_WINDOW` — suppresses the console window a child process
/// would otherwise flash on screen.
///
/// Declared once here rather than re-derived at each call site: it was spelled
/// out in six modules, in two different notations, which is exactly the kind of
/// scattered OS detail the Non-goal on cross-platform support rules out. Only
/// meaningful on Windows, so callers keep their `#[cfg(windows)]` guard.
#[cfg(windows)]
pub const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// The current user's home directory.
///
/// - **Windows:** `%USERPROFILE%`, falling back to `%HOME%` (set by Git Bash
///   and other POSIX-ish shells).
/// - **Other:** `$HOME`, falling back to `%USERPROFILE%`.
///
/// One resolver rather than three: `path_safety`, `gcloud_iap` and `local`
/// each had their own, and `local`'s read `USERPROFILE` with no fallback at
/// all — which would silently do nothing off Windows.
pub fn home_dir() -> Option<PathBuf> {
    home_dir_from(
        std::env::var_os("USERPROFILE").map(PathBuf::from),
        std::env::var_os("HOME").map(PathBuf::from),
    )
}

/// The preference order, taking both values as arguments so it is testable
/// without mutating process-wide environment variables.
fn home_dir_from(userprofile: Option<PathBuf>, home: Option<PathBuf>) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        userprofile.or(home)
    }
    #[cfg(not(windows))]
    {
        home.or(userprofile)
    }
}

/// Open `dir` in the platform's file manager.
///
/// Two commands reveal a folder to the user -- the debug log folder and the
/// SSH key folder -- and each would otherwise carry its own `explorer.exe` /
/// `xdg-open` pair. The Non-goal on cross-platform support puts that branch
/// here instead, in the one module meant to be swapped. This is the same
/// reasoning that gave `file_perms` its single `icacls` invocation.
///
/// The folder only, never `/select,<file>`: selecting a file means passing a
/// user-supplied name through `explorer.exe`'s comma-separated argument
/// syntax, which quotes badly, and the folder answers the question either way.
///
/// Spawns and returns -- the file manager outlives this call, and nothing here
/// waits on it.
pub fn open_in_file_manager(dir: &std::path::Path) -> std::io::Result<()> {
    #[cfg(windows)]
    const PROGRAM: &str = "explorer.exe";
    #[cfg(not(windows))]
    const PROGRAM: &str = "xdg-open";

    tokio::process::Command::new(PROGRAM)
        .arg(dir.to_string_lossy().as_ref())
        .spawn()
        .map(|_| ())
}
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn home_dir_prefers_the_platform_native_variable() {
        let up = PathBuf::from(r"C:Usersme");
        let home = PathBuf::from("/home/me");
        let picked = home_dir_from(Some(up.clone()), Some(home.clone()));
        #[cfg(windows)]
        assert_eq!(picked, Some(up));
        #[cfg(not(windows))]
        assert_eq!(picked, Some(home));
    }

    #[test]
    fn home_dir_falls_back_to_the_other_variable() {
        // Git Bash sets HOME but not USERPROFILE for some shells, and the
        // reverse holds on a Unix box running under a compatibility layer.
        assert_eq!(
            home_dir_from(None, Some(PathBuf::from("/home/me"))),
            Some(PathBuf::from("/home/me"))
        );
        assert_eq!(
            home_dir_from(Some(PathBuf::from("/u/me")), None),
            Some(PathBuf::from("/u/me"))
        );
    }

    #[test]
    fn home_dir_is_none_when_neither_is_set() {
        assert_eq!(home_dir_from(None, None), None);
    }
}

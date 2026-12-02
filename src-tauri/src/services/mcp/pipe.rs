//! The named pipe between the bridge (`hotty.exe --mcp-bridge`) and the app.
//!
//! Three guards keep other people off it:
//! - the pipe's DACL grants access to the current user's SID only;
//! - remote (SMB) clients are rejected;
//! - the bridge checks that the process serving the pipe runs as the same
//!   user, so a pipe another account created first cannot pose as HoTTY.
//!
//! The name carries the user's SID, so two people signed in to one PC get two
//! different pipes.

use std::io;

use tokio::net::windows::named_pipe::{
    ClientOptions, NamedPipeClient, NamedPipeServer, ServerOptions,
};
use windows::core::{HSTRING, PWSTR};
use windows::Win32::Foundation::{CloseHandle, LocalFree, HANDLE, HLOCAL};
use windows::Win32::Security::Authorization::{
    ConvertSidToStringSidW, ConvertStringSecurityDescriptorToSecurityDescriptorW, SDDL_REVISION_1,
};
use windows::Win32::Security::{
    GetLengthSid, GetTokenInformation, TokenUser, PSECURITY_DESCRIPTOR, PSID, SECURITY_ATTRIBUTES,
    TOKEN_QUERY, TOKEN_USER,
};
use windows::Win32::System::Pipes::GetNamedPipeServerProcessId;
use windows::Win32::System::Threading::{
    GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION,
};

/// Win32 `ERROR_PIPE_BUSY`: every instance is in use; try again shortly.
const ERROR_PIPE_BUSY: i32 = 231;

/// Closes a Win32 handle on drop.
struct OwnedHandle(HANDLE);

impl Drop for OwnedHandle {
    fn drop(&mut self) {
        // SAFETY: the handle came from a successful Open* call and is closed
        // exactly once, here.
        unsafe {
            let _ = CloseHandle(self.0);
        }
    }
}

/// The user SID (raw bytes) of the process whose token is `token`.
fn token_user_sid(token: &OwnedHandle) -> io::Result<Vec<u8>> {
    let mut needed = 0u32;
    // SAFETY: a size query — no buffer is written, only `needed`. It "fails"
    // with ERROR_INSUFFICIENT_BUFFER by design, so the result is ignored.
    unsafe {
        let _ = GetTokenInformation(token.0, TokenUser, None, 0, &mut needed);
    }
    if needed == 0 {
        return Err(io::Error::last_os_error());
    }
    // u64 storage keeps the TOKEN_USER header suitably aligned.
    let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
    // SAFETY: `buf` holds at least `needed` bytes and lives across the call.
    // On success Windows wrote a TOKEN_USER at its start whose `Sid` points
    // into the same buffer; we read it before `buf` is dropped.
    unsafe {
        GetTokenInformation(
            token.0,
            TokenUser,
            Some(buf.as_mut_ptr().cast()),
            needed,
            &mut needed,
        )
        .map_err(io::Error::other)?;
        let user = &*(buf.as_ptr() as *const TOKEN_USER);
        let sid = user.User.Sid;
        let len = GetLengthSid(sid) as usize;
        Ok(std::slice::from_raw_parts(sid.0 as *const u8, len).to_vec())
    }
}

/// The SID of the user running this process.
pub fn current_user_sid() -> io::Result<Vec<u8>> {
    let mut token = HANDLE::default();
    // SAFETY: GetCurrentProcess returns a pseudo-handle that needs no closing;
    // `token` receives a real handle that OwnedHandle closes.
    unsafe { OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) }
        .map_err(io::Error::other)?;
    token_user_sid(&OwnedHandle(token))
}

/// The SID of the user running process `pid`. Fails when we may not look —
/// which for another account's process is the normal outcome.
fn process_user_sid(pid: u32) -> io::Result<Vec<u8>> {
    // SAFETY: plain handle-returning calls; both handles are closed by
    // OwnedHandle.
    let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }
        .map_err(io::Error::other)?;
    let process = OwnedHandle(process);
    let mut token = HANDLE::default();
    unsafe { OpenProcessToken(process.0, TOKEN_QUERY, &mut token) }.map_err(io::Error::other)?;
    token_user_sid(&OwnedHandle(token))
}

/// `S-1-5-21-…` form of a raw SID.
fn sid_string(sid: &[u8]) -> io::Result<String> {
    let mut out = PWSTR::null();
    // SAFETY: `sid` is a valid SID copied out of a token; Windows allocates
    // `out` with LocalAlloc and we free it after copying.
    unsafe {
        ConvertSidToStringSidW(PSID(sid.as_ptr() as *mut _), &mut out).map_err(io::Error::other)?;
        let s = out.to_string().map_err(io::Error::other);
        let _ = LocalFree(Some(HLOCAL(out.0 as *mut _)));
        s
    }
}

/// `\\.\pipe\hotty-mcp-<SID>` for the current user.
pub fn pipe_name() -> io::Result<String> {
    Ok(pipe_name_for(&sid_string(&current_user_sid()?)?))
}

fn pipe_name_for(sid: &str) -> String {
    format!(r"\\.\pipe\hotty-mcp-{sid}")
}

/// Create one server instance whose DACL admits only the current user.
/// `first` makes creation fail if anyone already owns the name.
pub fn create_server(name: &str, first: bool) -> io::Result<NamedPipeServer> {
    let sid = sid_string(&current_user_sid()?)?;
    // P = protected (no inherited entries); one allow entry: generic-all for
    // this user. Everyone else — other users, the anonymous account — gets
    // nothing.
    let sddl = HSTRING::from(format!("D:P(A;;GA;;;{sid})"));
    let mut sd = PSECURITY_DESCRIPTOR::default();
    // SAFETY: Windows allocates `sd` with LocalAlloc; it stays valid until the
    // LocalFree below, which runs after CreateNamedPipe has copied it into the
    // new object. `attrs` only lives for the duration of the call.
    unsafe {
        ConvertStringSecurityDescriptorToSecurityDescriptorW(&sddl, SDDL_REVISION_1, &mut sd, None)
            .map_err(io::Error::other)?;
        let mut attrs = SECURITY_ATTRIBUTES {
            nLength: std::mem::size_of::<SECURITY_ATTRIBUTES>() as u32,
            lpSecurityDescriptor: sd.0,
            bInheritHandle: false.into(),
        };
        let server = ServerOptions::new()
            .first_pipe_instance(first)
            .reject_remote_clients(true)
            .create_with_security_attributes_raw(
                name,
                (&mut attrs as *mut SECURITY_ATTRIBUTES).cast(),
            );
        let _ = LocalFree(Some(HLOCAL(sd.0)));
        server
    }
}

/// Why the bridge could not reach the app.
#[derive(Debug)]
pub enum ConnectError {
    /// No pipe: HoTTY is closed or the feature is off.
    NotRunning,
    /// A pipe exists but is served by someone else.
    WrongOwner,
    Other(io::Error),
}

/// Open the pipe and confirm the server runs as this user.
pub async fn connect_client(name: &str) -> Result<NamedPipeClient, ConnectError> {
    let mut tries = 0;
    let client = loop {
        match ClientOptions::new().open(name) {
            Ok(c) => break c,
            Err(e) if e.raw_os_error() == Some(ERROR_PIPE_BUSY) && tries < 20 => {
                tries += 1;
                tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => return Err(ConnectError::NotRunning),
            Err(e) => return Err(ConnectError::Other(e)),
        }
    };

    use std::os::windows::io::AsRawHandle;
    let mut pid = 0u32;
    // SAFETY: the handle belongs to `client`, which outlives this call.
    unsafe { GetNamedPipeServerProcessId(HANDLE(client.as_raw_handle()), &mut pid) }
        .map_err(|e| ConnectError::Other(io::Error::other(e)))?;
    let mine = current_user_sid().map_err(ConnectError::Other)?;
    match process_user_sid(pid) {
        Ok(theirs) if theirs == mine => Ok(client),
        _ => Err(ConnectError::WrongOwner),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn name_carries_the_sid() {
        assert_eq!(
            pipe_name_for("S-1-5-21-1-2-3-1001"),
            r"\\.\pipe\hotty-mcp-S-1-5-21-1-2-3-1001"
        );
    }

    #[test]
    fn current_sid_round_trips_to_string() {
        let sid = current_user_sid().unwrap();
        assert!(sid_string(&sid).unwrap().starts_with("S-1-"));
    }

    #[tokio::test]
    async fn same_user_client_connects_and_a_second_first_instance_is_refused() {
        let name = format!(r"\\.\pipe\hotty-mcp-test-{}", std::process::id());
        let server = create_server(&name, true).unwrap();
        assert!(
            create_server(&name, true).is_err(),
            "first_pipe_instance must refuse a squatter"
        );
        let accept = tokio::spawn(async move {
            server.connect().await.unwrap();
            server
        });
        let client = connect_client(&name).await;
        assert!(client.is_ok(), "{:?}", client.err());
        accept.await.unwrap();
    }

    #[tokio::test]
    async fn missing_pipe_reads_as_not_running() {
        let r = connect_client(r"\\.\pipe\hotty-mcp-test-does-not-exist").await;
        assert!(matches!(r, Err(ConnectError::NotRunning)));
    }
}

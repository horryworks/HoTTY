//! `hotty.exe --mcp-bridge`: the program an MCP client launches.
//!
//! It answers `initialize`, `tools/list` and `ping` itself, so the client
//! sees HoTTY's tools even while the app is closed. Each `tools/call` is
//! forwarded over the named pipe to the running app; when the app is not
//! there, the call comes back as a tool error that says what to do.
//!
//! Runs before Tauri starts (see `main.rs`) — the single-instance plugin would
//! otherwise turn this launch into a new window of the running app.

use std::collections::HashSet;
use std::io;
use std::sync::{Arc, Mutex};

use serde_json::Value;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::sync::mpsc;

use super::pipe::{self, ConnectError};
use super::protocol::{self, Incoming, MAX_LINE_BYTES};

/// Read one `\n`-terminated line (without the terminator). `Ok(None)` at
/// end of stream. A line longer than `MAX_LINE_BYTES` is an error: the peer
/// is broken or hostile and the stream cannot be resynchronised.
pub async fn read_line<R: AsyncBufRead + Unpin>(r: &mut R) -> io::Result<Option<String>> {
    let mut buf = Vec::new();
    let n = (&mut *r)
        .take(MAX_LINE_BYTES as u64 + 1)
        .read_until(b'\n', &mut buf)
        .await?;
    if n == 0 {
        return Ok(None);
    }
    if buf.last() != Some(&b'\n') && buf.len() > MAX_LINE_BYTES {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "line too long"));
    }
    while matches!(buf.last(), Some(b'\n' | b'\r')) {
        buf.pop();
    }
    String::from_utf8(buf)
        .map(Some)
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "line is not UTF-8"))
}

/// The live link to the app, if any.
struct Link {
    tx: mpsc::Sender<String>,
}

/// Calls forwarded to the app and not yet answered. Keyed by the id's JSON
/// text so numeric and string ids both work.
type Waiting = Arc<Mutex<HashSet<String>>>;

fn error_result_line(id: &Value, text: &str) -> String {
    protocol::result_response(id, protocol::tool_text(text, true)).to_string()
}

async fn open_link(
    name: &str,
    client_name: Option<&str>,
    out: mpsc::Sender<String>,
    waiting: Waiting,
    link: Arc<tokio::sync::Mutex<Option<Link>>>,
) -> Result<(), String> {
    let client = match pipe::connect_client(name).await {
        Ok(c) => c,
        Err(ConnectError::NotRunning) => return Err(protocol::NOT_RUNNING_TEXT.into()),
        Err(ConnectError::WrongOwner) => {
            return Err(
                "Refusing to talk to the HoTTY pipe: it is served by another user's process."
                    .into(),
            )
        }
        Err(ConnectError::Other(e)) => return Err(format!("Could not reach HoTTY: {e}")),
    };
    let (read, mut write) = tokio::io::split(client);
    let (tx, mut rx) = mpsc::channel::<String>(64);
    // First line: who the client is, so HoTTY can name it in the approval
    // dialog. Queued before any call, so it always arrives first.
    if let Some(client_name) = client_name {
        let hello = serde_json::json!({
            "jsonrpc": "2.0",
            "method": protocol::CLIENT_HELLO,
            "params": { "name": client_name },
        });
        let _ = tx.send(hello.to_string()).await;
    }

    // Pipe writer.
    tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            if write.write_all(line.as_bytes()).await.is_err()
                || write.write_all(b"\n").await.is_err()
            {
                break;
            }
        }
    });

    // Pipe reader: relay responses; when the app goes away, fail what was
    // still waiting so the client is not left hanging.
    let link2 = link.clone();
    tokio::spawn(async move {
        let mut reader = BufReader::new(read);
        while let Ok(Some(line)) = read_line(&mut reader).await {
            if let Some(id) = protocol::response_id(&line) {
                waiting
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .remove(&id.to_string());
            }
            if out.send(line).await.is_err() {
                return;
            }
        }
        *link2.lock().await = None;
        let ids: Vec<String> = waiting
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .drain()
            .collect();
        for id in ids {
            let id: Value = serde_json::from_str(&id).unwrap_or(Value::Null);
            let _ = out
                .send(error_result_line(
                    &id,
                    "HoTTY closed the connection before answering.",
                ))
                .await;
        }
    });

    *link.lock().await = Some(Link { tx });
    Ok(())
}

/// Entry point for `--mcp-bridge`. Returns the process exit code.
pub fn run() -> i32 {
    let rt = match tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
    {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("hotty mcp bridge: cannot start runtime: {e}");
            return 1;
        }
    };
    rt.block_on(run_async())
}

async fn run_async() -> i32 {
    let name = match pipe::pipe_name() {
        Ok(n) => n,
        Err(e) => {
            eprintln!("hotty mcp bridge: cannot name the pipe: {e}");
            return 1;
        }
    };

    // Everything bound for stdout goes through one writer task, so lines
    // from the local answers and from the app never interleave.
    let (out_tx, mut out_rx) = mpsc::channel::<String>(64);
    let stdout_task = tokio::spawn(async move {
        let mut stdout = tokio::io::stdout();
        while let Some(line) = out_rx.recv().await {
            if stdout.write_all(line.as_bytes()).await.is_err()
                || stdout.write_all(b"\n").await.is_err()
                || stdout.flush().await.is_err()
            {
                break;
            }
        }
    });

    let link: Arc<tokio::sync::Mutex<Option<Link>>> = Arc::new(tokio::sync::Mutex::new(None));
    let waiting: Waiting = Arc::new(Mutex::new(HashSet::new()));
    let mut stdin = BufReader::new(tokio::io::stdin());
    // The client's name from `initialize`, passed on to HoTTY.
    let mut client: Option<String> = None;

    loop {
        let line = match read_line(&mut stdin).await {
            Ok(Some(l)) => l,
            Ok(None) => break,
            Err(e) => {
                eprintln!("hotty mcp bridge: {e}");
                break;
            }
        };
        if line.trim().is_empty() {
            continue;
        }
        let (id, method, params) = match protocol::parse_line(&line) {
            Ok(Incoming::Request { id, method, params }) => (id, method, params),
            Ok(_) => continue,
            Err(resp) => {
                let _ = out_tx.send(resp.to_string()).await;
                continue;
            }
        };
        if method == "initialize" {
            client = protocol::client_label(&params);
        }
        if let Some(local) = protocol::answer_local(&id, &method, &params) {
            let _ = out_tx.send(local.to_string()).await;
            continue;
        }

        // tools/call → the app.
        let mut guard = link.lock().await;
        if guard.as_ref().is_none_or(|l| l.tx.is_closed()) {
            *guard = None;
            drop(guard);
            if let Err(text) = open_link(
                &name,
                client.as_deref(),
                out_tx.clone(),
                waiting.clone(),
                link.clone(),
            )
            .await
            {
                let _ = out_tx.send(error_result_line(&id, &text)).await;
                continue;
            }
            guard = link.lock().await;
        }
        let sent = match guard.as_ref() {
            Some(l) => {
                waiting
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .insert(id.to_string());
                l.tx.send(line).await.is_ok()
            }
            None => false,
        };
        drop(guard);
        if !sent {
            waiting
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .remove(&id.to_string());
            let _ = out_tx
                .send(error_result_line(&id, protocol::NOT_RUNNING_TEXT))
                .await;
        }
    }

    // The client closed stdin: it is quitting. Give calls already forwarded a
    // moment to come back, then leave. The pipe reader holds a clone of
    // `out_tx` and blocks on the pipe for ever, so waiting for the stdout task
    // to finish on its own would keep this process alive after the client is
    // gone. Returning drops the runtime, which cancels the remaining tasks.
    let deadline = tokio::time::Instant::now() + EXIT_GRACE;
    while !waiting.lock().unwrap_or_else(|e| e.into_inner()).is_empty()
        && tokio::time::Instant::now() < deadline
    {
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
    }
    *link.lock().await = None;
    drop(out_tx);
    // Let the writer flush what is queued; it may never see the channel close.
    let _ = tokio::time::timeout(std::time::Duration::from_millis(500), stdout_task).await;
    0
}

/// How long the bridge waits for forwarded calls after the client hangs up.
const EXIT_GRACE: std::time::Duration = std::time::Duration::from_secs(3);

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn read_line_splits_and_trims() {
        let data: &[u8] = b"{\"a\":1}\r\nsecond\nlast";
        let mut r = BufReader::new(data);
        assert_eq!(
            read_line(&mut r).await.unwrap().as_deref(),
            Some("{\"a\":1}")
        );
        assert_eq!(read_line(&mut r).await.unwrap().as_deref(), Some("second"));
        assert_eq!(read_line(&mut r).await.unwrap().as_deref(), Some("last"));
        assert_eq!(read_line(&mut r).await.unwrap(), None);
    }

    #[tokio::test]
    async fn read_line_rejects_an_endless_line() {
        let data = vec![b'x'; MAX_LINE_BYTES + 10];
        let mut r = BufReader::new(&data[..]);
        assert!(read_line(&mut r).await.is_err());
    }
}

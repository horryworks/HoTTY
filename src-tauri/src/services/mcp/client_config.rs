//! The snippet that registers `hotty.exe --mcp-bridge` with an MCP client.
//! Each client keeps its server list in its own format; the Settings tab lets
//! the user pick theirs and copies the matching text.

use serde::Deserialize;
use serde_json::json;

/// MCP clients whose config format HoTTY knows.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ClientKind {
    /// `claude_desktop_config.json`.
    ClaudeDesktop,
    /// A `claude mcp add` command line.
    ClaudeCode,
    /// VS Code's `mcp.json` (`servers`, with `type`).
    Vscode,
    /// `~/.cursor/mcp.json`.
    Cursor,
    /// Gemini CLI's `settings.json`.
    GeminiCli,
    /// Codex's `config.toml`.
    Codex,
}

/// Name the server is registered under in every client.
const SERVER_KEY: &str = "hotty";
const BRIDGE_ARG: &str = "--mcp-bridge";

/// The text to paste into `kind`'s config for the executable at `exe`.
pub fn render(kind: ClientKind, exe: &str) -> String {
    match kind {
        ClientKind::ClaudeDesktop | ClientKind::Cursor | ClientKind::GeminiCli => pretty(&json!({
            "mcpServers": { SERVER_KEY: { "command": exe, "args": [BRIDGE_ARG] } }
        })),
        ClientKind::Vscode => pretty(&json!({
            "servers": { SERVER_KEY: { "type": "stdio", "command": exe, "args": [BRIDGE_ARG] } }
        })),
        // A JSON string is also a valid TOML basic string: same quote and
        // backslash escapes, and control characters as \uXXXX.
        ClientKind::Codex => format!(
            "[mcp_servers.{SERVER_KEY}]\ncommand = {}\nargs = [\"{BRIDGE_ARG}\"]\n",
            serde_json::Value::String(exe.to_string())
        ),
        // Windows paths cannot contain `"`, so plain double quotes are enough
        // for both PowerShell and cmd.
        ClientKind::ClaudeCode => {
            format!("claude mcp add --scope user {SERVER_KEY} -- \"{exe}\" {BRIDGE_ARG}")
        }
    }
}

fn pretty(v: &serde_json::Value) -> String {
    serde_json::to_string_pretty(v).unwrap_or_else(|_| v.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::Value;

    const EXE: &str = r"C:\Program Files\HoTTY\hotty.exe";

    #[test]
    fn json_formats_round_trip_the_path() {
        for kind in [
            ClientKind::ClaudeDesktop,
            ClientKind::Cursor,
            ClientKind::GeminiCli,
        ] {
            let v: Value = serde_json::from_str(&render(kind, EXE)).unwrap();
            assert_eq!(v["mcpServers"]["hotty"]["command"], EXE);
            assert_eq!(v["mcpServers"]["hotty"]["args"][0], "--mcp-bridge");
        }
        let v: Value = serde_json::from_str(&render(ClientKind::Vscode, EXE)).unwrap();
        assert_eq!(v["servers"]["hotty"]["type"], "stdio");
        assert_eq!(v["servers"]["hotty"]["command"], EXE);
    }

    #[test]
    fn codex_toml_escapes_backslashes() {
        let t = render(ClientKind::Codex, EXE);
        assert!(t.starts_with("[mcp_servers.hotty]\n"));
        assert!(
            t.contains(r#"command = "C:\\Program Files\\HoTTY\\hotty.exe""#),
            "{t}"
        );
        assert!(t.contains(r#"args = ["--mcp-bridge"]"#));
    }

    #[test]
    fn claude_code_is_one_quoted_command() {
        assert_eq!(
            render(ClientKind::ClaudeCode, EXE),
            r#"claude mcp add --scope user hotty -- "C:\Program Files\HoTTY\hotty.exe" --mcp-bridge"#
        );
    }

    #[test]
    fn kinds_deserialize_from_camel_case() {
        let k: ClientKind = serde_json::from_str(r#""geminiCli""#).unwrap();
        assert_eq!(k, ClientKind::GeminiCli);
        assert!(serde_json::from_str::<ClientKind>(r#""chatgpt""#).is_err());
    }
}

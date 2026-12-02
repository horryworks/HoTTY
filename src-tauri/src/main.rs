// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // Must branch before Tauri starts: the single-instance plugin would turn
    // this launch into a new window of the running app (ADR-028).
    if std::env::args().nth(1).as_deref() == Some("--mcp-bridge") {
        std::process::exit(app_lib::run_mcp_bridge());
    }
    app_lib::run();
}

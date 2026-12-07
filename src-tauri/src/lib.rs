pub mod commands;
pub mod services;

use std::sync::Arc;

use tauri::Manager;
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

use commands::ai::{
    ai_auth_auto, ai_auth_logout, ai_auth_start, ai_auth_status, ai_chat_cancel, ai_chat_clear,
    ai_chat_send, ai_classify_command, ai_list_locations, ai_list_models, ai_set_location,
    ai_set_provider, select_service_account_key_file, AIServiceState, ApprovedServiceAccountKeys,
};
use commands::chat_log::{ai_chat_log_append, ai_chat_log_close};
use commands::dpapi::{dpapi_decrypt, dpapi_decrypt_batch, dpapi_encrypt, dpapi_encrypt_batch};
use commands::file_server::{
    file_server_firewall_allow, file_server_firewall_status, file_server_local_addresses,
    file_server_sftp_start, file_server_sftp_stop, file_server_tftp_start, file_server_tftp_stop,
};
use commands::host_tree::{
    decrypt_import_file, export_htree, migrate_host_tree_credentials, select_import_file,
    ImportPathState,
};
use commands::iap_tunnel::{
    gce_iap_get_cache, gce_iap_list_vm_actions, gce_iap_refresh_cache, gce_iap_respond_vm_start,
    gce_iap_run_auth_login, gce_iap_start_instance, gce_iap_stop_instance,
};
use commands::licenses::get_third_party_licenses;
use commands::log_viewer::{confirm_log_dir, list_log_files, read_log_file};
use commands::mcp::{mcp_client_config, mcp_client_count, mcp_reply, mcp_set_enabled};
use commands::netbox::{
    netbox_connect, netbox_disconnect, netbox_fetch_snapshot, netbox_has_token, netbox_probe,
};
use commands::ping_monitor::{
    ping_monitor_start, ping_monitor_stop, ping_monitor_update_interval,
    ping_monitor_update_targets,
};
use commands::session::{
    adopt_sessions, connect_session, disconnect_session, list_all_sessions, send_input,
    ssh_host_key_response, term_resize, update_session_logging, SessionState,
};
use commands::snmp_watcher::{snmp_watcher_start, snmp_watcher_stop, snmp_watcher_update_interval};
use commands::ssh_algorithms::{get_ssh_algorithms, save_ssh_algorithms};
use commands::ssh_keys::{
    delete_ssh_key, export_ssh_public_key, generate_ssh_key, list_ssh_keys, open_ssh_key_folder,
    read_ssh_public_key,
};
use commands::sync::broadcast_shared_change;
use commands::system::{
    detect_git_bash, focus_window, list_serial_ports, list_system_fonts, list_wsl_distributions,
    open_debug_log_folder, open_external, set_title_bar_colors,
};
use commands::themes::{delete_custom_theme, get_themes, save_custom_theme};
use commands::updater::{
    check_for_updates, updater_cancel_install, updater_install_version, updater_list_releases,
};
use commands::utilities::{log_debug, select_folder, select_image};
use commands::watch::{clear_watch_buffer, get_watch_buffer, set_watching, take_watch_buffer};
use commands::web_browser::{
    web_browser_back, web_browser_clear_browsing_data, web_browser_create, web_browser_current_url,
    web_browser_destroy, web_browser_export_bookmarks, web_browser_forward,
    web_browser_import_bookmarks, web_browser_navigate, web_browser_reload, web_browser_set_bounds,
    web_browser_set_visible, web_browser_set_zoom, web_browser_stop,
};
use commands::window::{
    create_ai_chat_window, create_app_window, create_window, list_window_labels,
    set_window_always_on_top, WindowCounterState,
};
use services::ai::providers::anthropic::AnthropicProvider;
use services::ai::providers::gemini::GeminiProvider;
use services::ai::providers::local::LocalProvider;
use services::ai::providers::openai::OpenAIProvider;
use services::ai::providers::vertexai::VertexAIProvider;
use services::ai::{AIProviderRegistry, AIService};
use services::file_server::FileServerState;
use services::iap_tunnel::GcloudCacheState;
use services::log_manager::LogManager;
use services::mcp::McpState;
use services::netbox::NetboxState;
use services::ping_monitor::PingMonitorState;
use services::session_service::{PendingSizes, SessionOwners};
use services::snmp::SnmpWatcherState;
use services::updater::UpdaterState;
use services::watch_buffer::WatchBufferState;
use services::web_browser::WebBrowserState;

/// Disconnect and clean up every session owned by a window that just closed, so
/// closing one window never leaks another window's sockets/PTYs or its backend
/// watch/owner state. (Tauri exits the process when the last window closes, at
/// which point the OS reclaims everything regardless.)
fn cleanup_window_sessions(app: &tauri::AppHandle, label: &str) {
    let owners = app.state::<SessionOwners>();
    let ids = owners.sessions_for(label);
    if ids.is_empty() {
        return;
    }
    // Abandon connects still in flight. They are not in the session map yet,
    // so the teardown below cannot reach them; `connect_session` cleans each
    // one up when it sees the cancel. Synchronous and non-blocking.
    let connecting = app.state::<SessionState>().connecting.clone();
    for id in &ids {
        connecting.cancel(id);
    }
    let watch = app.state::<WatchBufferState>();
    for id in &ids {
        watch.remove(id);
        owners.remove(id);
    }
    // This window may also have been WATCHING sessions owned by OTHER windows;
    // drop those watches so they don't leak (keeping the hot append path engaged
    // and buffering for a reader that no longer exists).
    watch.remove_watcher_for_window(label);
    let sessions = app.state::<SessionState>().sessions.clone();
    let log_manager = (*app.state::<LogManager>()).clone();
    tauri::async_runtime::spawn(async move {
        for id in &ids {
            log_manager.stop_logging(id).await;
        }
        // Remove every owned session under the map lock, then release the lock
        // before awaiting disconnect() — teardown of one window's sessions must
        // not block session commands from the surviving windows.
        let removed = {
            let mut map = sessions.lock().await;
            let mut v = Vec::new();
            for id in &ids {
                if let Some((service, _meta)) = map.remove(id) {
                    v.push(service);
                }
            }
            v
        };
        for shared in removed {
            let mut service = shared.lock().await;
            let _ = service.disconnect().await;
        }
    });
}

/// Stop the File Server (TFTP/SFTP) instances a closing window owned, so their
/// listeners don't outlive the window in this shared process. Mirrors
/// [`cleanup_window_sessions`]; a window that ran no File Server is a cheap no-op.
fn cleanup_window_file_servers(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<FileServerState>();
    let tftp = state.tftp.clone();
    let sftp = state.sftp.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        services::file_server::stop_servers_for_window(&tftp, &sftp, &label).await;
    });
}

/// Stop the SNMP interface-traffic watchers a closing window owned, so their
/// poll loops don't keep querying devices after the window is gone. Mirrors
/// [`cleanup_window_file_servers`]; a window with no watcher is a cheap no-op.
fn cleanup_window_snmp_watchers(app: &tauri::AppHandle, label: &str) {
    let watchers = app.state::<SnmpWatcherState>().watchers.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        services::snmp::stop_watchers_for_window(&watchers, &label).await;
    });
}

/// Stop the ping monitors a closing window owned, so their ping loops don't
/// keep running after the window is gone. Mirrors [`cleanup_window_snmp_watchers`];
/// a window with no monitor is a cheap no-op.
fn cleanup_window_ping_monitors(app: &tauri::AppHandle, label: &str) {
    let monitors = app.state::<PingMonitorState>().monitors.clone();
    let label = label.to_string();
    tauri::async_runtime::spawn(async move {
        services::ping_monitor::stop_monitors_for_window(&monitors, &label).await;
    });
}

/// Drop the Web Browser panes a closing window owned, so the cookie sweeper can
/// see that no pane is open and stop. Without this the 20-second loop runs for
/// the life of the process against webview handles the OS already destroyed.
///
/// Synchronous, unlike its neighbours: `WebBrowserState` uses `std::sync::Mutex`
/// and there is nothing to await — the same shape as `cancel_for_window` below.
fn cleanup_window_web_browsers(app: &tauri::AppHandle, label: &str) {
    let state = app.state::<WebBrowserState>();
    services::web_browser::destroy_for_window(&state, label);
}

/// Answer a `hottybg` request: only for app webviews, and only a file name
/// that `background_image` wrote into its own folder.
fn serve_background_image<R: tauri::Runtime>(
    ctx: &tauri::UriSchemeContext<'_, R>,
    request: &tauri::http::Request<Vec<u8>>,
) -> tauri::http::Response<Vec<u8>> {
    use tauri::http::{header, Response, StatusCode};

    let not_found = || {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .body(Vec::new())
            .unwrap_or_default()
    };
    if !is_app_webview(ctx.webview_label()) {
        return not_found();
    }
    let Ok(data_dir) = ctx.app_handle().path().app_data_dir() else {
        return not_found();
    };
    let dir = data_dir.join(services::background_image::DIR_NAME);
    let Some((path, mime)) = services::background_image::resolve(&dir, request.uri().path()) else {
        return not_found();
    };
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder()
            .header(header::CONTENT_TYPE, mime)
            .header(header::X_CONTENT_TYPE_OPTIONS, "nosniff")
            // An SVG background must not run script or fetch anything.
            .header(
                header::CONTENT_SECURITY_POLICY,
                "default-src 'none'; style-src 'unsafe-inline'",
            )
            .body(bytes)
            .unwrap_or_else(|_| not_found()),
        Err(_) => not_found(),
    }
}

/// Whether a webview is one of HoTTY's own app webviews — the `main` window or a
/// `win-*` window (`win-N`, `win-ai-N`) — rather than a Web Browser pane's child
/// webview (`wb-child-*`), which shows a remote page.
fn is_app_webview(label: &str) -> bool {
    label == "main" || label.starts_with("win-")
}

/// Refuse every app command that does not come from an app webview.
///
/// Tauri injects its IPC bridge (`__TAURI_INTERNALS__`, the invoke key, the IPC
/// handler) into EVERY webview it builds, including the Web Browser pane's
/// `add_child` webview that loads an arbitrary remote page. With no app ACL
/// manifest, tauri 2.10.x checks the ACL only for plugin commands, so without
/// this guard any page opened in that pane could call `connect_session` +
/// `send_input` and run commands on this machine, inject input into open SSH
/// sessions, or read terminal output. (tauri 2.11 adds a remote-origin check of
/// its own; this guard does not depend on it.)
///
/// Plugin commands (`plugin:*`) never reach an app invoke handler — they stay
/// behind the capability ACL, which is scoped to local origins.
fn app_webviews_only(
    handler: impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static,
) -> impl Fn(tauri::ipc::Invoke<tauri::Wry>) -> bool + Send + Sync + 'static {
    move |invoke| {
        let label = invoke.message.webview_ref().label();
        if !is_app_webview(label) {
            log::warn!(
                "ipc: refused command `{}` from non-app webview `{label}`",
                invoke.message.command()
            );
            invoke
                .resolver
                .reject("IPC is not available to this webview");
            return true;
        }
        handler(invoke)
    }
}

/// Format the main window's title for a given app version (e.g. `HoTTY v2.0.9`).
/// Extracted from `setup` so the title contract has unit coverage without
/// booting a Tauri runtime.
fn main_window_title(version: &str) -> String {
    format!("HoTTY v{version}")
}

/// `hotty.exe --mcp-bridge`: relay MCP between stdio and the running app.
/// Called from `main` before Tauri starts. Returns the exit code.
pub fn run_mcp_bridge() -> i32 {
    #[cfg(windows)]
    {
        services::mcp::bridge::run()
    }
    #[cfg(not(windows))]
    {
        eprintln!("the MCP bridge is only available on Windows");
        1
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    services::local::accept_ctrl_c_in_children();
    tauri::Builder::default()
        // MUST be the first plugin registered (tauri-plugin-single-instance
        // requirement). A second EXE launch is forwarded here instead of
        // starting a second process; we open a new window in the existing one.
        .plugin(tauri_plugin_single_instance::init(
            |app: &tauri::AppHandle, _argv: Vec<String>, _cwd: String| {
                if let Err(e) = create_app_window(app) {
                    log::error!("single-instance: failed to open new window: {e}");
                }
            },
        ))
        .plugin(
            tauri_plugin_log::Builder::default()
                .level(if cfg!(debug_assertions) {
                    log::LevelFilter::Debug
                } else {
                    log::LevelFilter::Info
                })
                // russh's `client::encrypted` logs the raw userauth request it
                // is about to write, at DEBUG: `enc: [0, 0, 0, 57, 50, ...]`.
                // Those bytes are the SSH_MSG_USERAUTH_REQUEST — username and,
                // for password auth, the PASSWORD IN CLEARTEXT. A debug build
                // therefore wrote real credentials into the log file, and that
                // file is shared with (and appended to by) release builds.
                // Cap this one module at INFO so no build can do that. The
                // russh diagnostics actually worth having — negotiated
                // algorithms, kex progress, packet types — live in sibling
                // modules and stay at DEBUG.
                .level_for("russh::client::encrypted", log::LevelFilter::Info)
                // Same class of leak, different module: the SSH-agent client
                // dumps its request/response buffers at DEBUG. HoTTY does not
                // use an agent today; capping it keeps that true if it ever
                // does.
                .level_for("russh::keys::agent", log::LevelFilter::Info)
                // The plugin defaults to [Stdout, LogDir]. A release build sets
                // `windows_subsystem = "windows"` and has no console attached,
                // so every line was still being formatted and written to a
                // handle that goes nowhere. Keep Stdout only where a console
                // actually exists.
                .targets(if cfg!(debug_assertions) {
                    vec![
                        Target::new(TargetKind::Stdout),
                        Target::new(TargetKind::LogDir { file_name: None }),
                    ]
                } else {
                    vec![Target::new(TargetKind::LogDir { file_name: None })]
                })
                // Defaults are 40 KB + KeepOne, and KeepOne DELETES the file on
                // overflow rather than archiving it — so the debug log held at
                // most 40 KB and then vanished, which is usually less than one
                // session and routinely missing the lines that explain a bug
                // report. 512 KB with two archives caps the cost at ~1.5 MB.
                .max_file_size(512 * 1024)
                .rotation_strategy(RotationStrategy::KeepSome(2))
                .build(),
        )
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_opener::init())
        .manage(SessionState::new())
        .manage(LogManager::new())
        .manage(ImportPathState::new())
        .manage(ApprovedServiceAccountKeys::new())
        .manage(PingMonitorState::new())
        .manage(SnmpWatcherState::new())
        .manage(FileServerState::new())
        .manage(WebBrowserState::new())
        .manage(WindowCounterState::new())
        .manage(WatchBufferState::new())
        .manage(SessionOwners::new())
        .manage(McpState::new())
        .manage(PendingSizes::new())
        .manage(Arc::new(GcloudCacheState::new()))
        .manage(UpdaterState::new())
        // When a window closes, tear down only the sessions, File Server
        // instances, SNMP watchers, ping monitors and Web Browser panes it
        // owned (other windows keep running in this shared process).
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                cleanup_window_sessions(window.app_handle(), window.label());
                cleanup_window_file_servers(window.app_handle(), window.label());
                cleanup_window_snmp_watchers(window.app_handle(), window.label());
                cleanup_window_ping_monitors(window.app_handle(), window.label());
                cleanup_window_web_browsers(window.app_handle(), window.label());
                // A version switch downloads in the background and then exits
                // the whole app. If the window that asked for one is gone,
                // stop it rather than let it close the windows still open.
                let updater: tauri::State<UpdaterState> = window.app_handle().state();
                updater.cancel_for_window(window.label());
            }
        })
        // Pane background images (replaces Tauri's asset protocol, which
        // resolved UNC paths before its scope check — see background_image.rs).
        .register_uri_scheme_protocol(services::background_image::SCHEME, |ctx, request| {
            serve_background_image(&ctx, &request)
        })
        .setup(|app| {
            if let Some(window) = app.get_webview_window("main") {
                let version = app.package_info().version.to_string();
                let _ = window.set_title(&main_window_title(&version));
            }

            // Drop installer images left behind by an earlier version switch,
            // keeping only the newest. The image that was just used could not
            // be deleted while it was running, so this start is where it goes.
            services::updater::prune_images();

            let app_data_dir = app
                .path()
                .app_data_dir()
                .expect("Failed to resolve app data directory");

            // Bootstrap LogManager's approved-log-dirs persistence. The file
            // is per-user under app_data_dir, so the renderer cannot write
            // to it; this lets users approve a logging folder once and not
            // be re-prompted on every app launch.
            {
                let log_mgr_state: tauri::State<LogManager> = app.state();
                let log_mgr = (*log_mgr_state).clone();
                let persist_path = app_data_dir.join("approved_log_dirs.json");
                tauri::async_runtime::block_on(async move {
                    log_mgr.set_persist_path(persist_path).await;
                    log_mgr.load_persisted_approvals().await;
                });
            }

            // Load the persisted GCP discovery snapshot so the GCP pane can show
            // the last-known projects/instances instantly on launch and then
            // revalidate in the background (stale-while-revalidate). The file is
            // per-user under app_data_dir and contains no secrets.
            {
                let gcp_cache: tauri::State<Arc<GcloudCacheState>> = app.state();
                let persist_path = app_data_dir.join("gcp_discovery_cache.json");
                gcp_cache.set_persist_path(persist_path);
                gcp_cache.load_persisted();
            }

            app.manage(NetboxState::new(&app_data_dir));

            let mut registry = AIProviderRegistry::new();
            registry.register(Box::new(OpenAIProvider::new(app_data_dir.clone())));
            registry.register(Box::new(AnthropicProvider::new(app_data_dir.clone())));
            registry.register(Box::new(GeminiProvider::new(app_data_dir.clone())));
            registry.register(Box::new(LocalProvider::new(app_data_dir.clone())));
            registry.register(Box::new(VertexAIProvider::new(app_data_dir)));

            let service = AIService::new(registry, "openai");
            app.manage(AIServiceState::new(service));
            Ok(())
        })
        .invoke_handler(app_webviews_only(tauri::generate_handler![
            // Session management
            connect_session,
            disconnect_session,
            list_all_sessions,
            adopt_sessions,
            send_input,
            term_resize,
            update_session_logging,
            ssh_host_key_response,
            // System / utilities
            list_serial_ports,
            list_wsl_distributions,
            detect_git_bash,
            list_system_fonts,
            focus_window,
            open_debug_log_folder,
            open_external,
            set_title_bar_colors,
            create_window,
            create_ai_chat_window,
            list_window_labels,
            set_window_always_on_top,
            broadcast_shared_change,
            set_watching,
            get_watch_buffer,
            take_watch_buffer,
            clear_watch_buffer,
            // DPAPI encryption
            dpapi_encrypt,
            dpapi_decrypt,
            dpapi_encrypt_batch,
            dpapi_decrypt_batch,
            // Themes
            get_themes,
            save_custom_theme,
            delete_custom_theme,
            // Third-party licenses
            get_third_party_licenses,
            // SSH algorithms
            get_ssh_algorithms,
            save_ssh_algorithms,
            // SSH keys
            list_ssh_keys,
            generate_ssh_key,
            read_ssh_public_key,
            export_ssh_public_key,
            open_ssh_key_folder,
            delete_ssh_key,
            // Log viewer
            list_log_files,
            read_log_file,
            confirm_log_dir,
            // MCP bridge (ADR-028)
            mcp_set_enabled,
            mcp_client_count,
            mcp_client_config,
            mcp_reply,
            // AI chat logging
            ai_chat_log_append,
            ai_chat_log_close,
            // Host tree import/export
            export_htree,
            select_import_file,
            decrypt_import_file,
            migrate_host_tree_credentials,
            // Ping monitor
            ping_monitor_start,
            ping_monitor_stop,
            ping_monitor_update_targets,
            ping_monitor_update_interval,
            // Interface traffic watcher (SNMP)
            snmp_watcher_start,
            snmp_watcher_stop,
            snmp_watcher_update_interval,
            // File server (TFTP / SFTP)
            file_server_tftp_start,
            file_server_tftp_stop,
            file_server_sftp_start,
            file_server_sftp_stop,
            file_server_firewall_status,
            file_server_firewall_allow,
            file_server_local_addresses,
            // Web browser pane (embedded native webview)
            web_browser_create,
            web_browser_navigate,
            web_browser_current_url,
            web_browser_back,
            web_browser_forward,
            web_browser_reload,
            web_browser_stop,
            web_browser_set_bounds,
            web_browser_set_visible,
            web_browser_destroy,
            web_browser_set_zoom,
            web_browser_clear_browsing_data,
            web_browser_export_bookmarks,
            web_browser_import_bookmarks,
            // GCE IAP tunnel
            gce_iap_run_auth_login,
            gce_iap_respond_vm_start,
            gce_iap_get_cache,
            gce_iap_refresh_cache,
            gce_iap_start_instance,
            gce_iap_stop_instance,
            gce_iap_list_vm_actions,
            // Logging & file dialogs
            log_debug,
            select_image,
            select_folder,
            // AI
            ai_auth_start,
            ai_auth_auto,
            ai_auth_status,
            ai_auth_logout,
            ai_chat_send,
            ai_chat_cancel,
            ai_chat_clear,
            ai_classify_command,
            ai_list_models,
            ai_list_locations,
            ai_set_provider,
            ai_set_location,
            select_service_account_key_file,
            // NetBox
            netbox_connect,
            netbox_probe,
            netbox_disconnect,
            netbox_has_token,
            netbox_fetch_snapshot,
            // Updater
            check_for_updates,
            updater_list_releases,
            updater_install_version,
            updater_cancel_install,
        ]))
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        .run(|app_handle, event| {
            // The installer for an in-app version switch is spawned here rather
            // than in the command that downloaded it. By this point every window
            // and webview is gone, so NSIS killing this process — which it does
            // silently under `/P` — cannot cut off a localStorage write and take
            // the Host Tree with it.
            if let tauri::RunEvent::Exit = event {
                commands::updater::launch_pending_installer(app_handle);
            }
        });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
//
// `run` boots a full Tauri runtime and `cleanup_window_sessions` needs a live
// `AppHandle`, so neither is unit-testable here; we cover only the pure helpers
// this module defines (`main_window_title`, `is_app_webview`).
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn app_webviews_are_main_and_win_windows() {
        assert!(is_app_webview("main"));
        assert!(is_app_webview("win-2"));
        assert!(is_app_webview(&format!(
            "{}3",
            commands::window::AI_WINDOW_PREFIX
        )));
    }

    #[test]
    fn web_browser_child_webviews_are_not_app_webviews() {
        let child = services::web_browser::label_for_pane("wb-lq2x3a-9f8e");
        assert!(!is_app_webview(&child));
        // Even a pane id shaped like an app label stays behind the prefix.
        assert!(!is_app_webview(&services::web_browser::label_for_pane(
            "main"
        )));
        assert!(!is_app_webview(&services::web_browser::label_for_pane(
            "win-1"
        )));
        assert!(!is_app_webview(""));
        assert!(!is_app_webview("mainx"));
    }

    #[test]
    fn main_window_title_formats_version() {
        assert_eq!(main_window_title("2.0.9-beta3"), "HoTTY v2.0.9-beta3");
        assert_eq!(main_window_title("1.0.0"), "HoTTY v1.0.0");
    }
}

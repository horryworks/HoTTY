import { invoke } from '@tauri-apps/api/core';
import { getVersion } from '@tauri-apps/api/app';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import {
  readText as clipboardReadText,
  writeText as clipboardWriteText,
} from '@tauri-apps/plugin-clipboard-manager';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { open as dialogOpen } from '@tauri-apps/plugin-dialog';
import { redactSensitive } from '../utils/redaction';
import { newRequestId, noteRequest } from '../utils/aiRequestTracker';
import { WINDOW_LABEL } from '../utils/windowLabel';
import type {
  WindowRect,
  NetboxProbeResult,
  NetboxSnapshot,
  ProtocolId,
  SshConnectionConfig,
  TelnetConnectionConfig,
  SerialConnectionConfig,
  WslConnectionConfig,
  LocalConnectionConfig,
  GcloudIapConnectionConfig,
  SessionDataPayload,
  SessionStatusPayload,
  IapConnectProgressPayload,
  SessionPtySizePayload,
  SessionErrorPayload,
  SessionInfo,
  SshHostKeyPromptPayload,
  SerialPortInfo,
  FontInfo,
  Theme,
  SshAlgorithms,
  SshKeyInfo,
  SshKeyListResult,
  GenerateSshKeyRequest,
  SaveThemeResult,
  ThirdPartyLicenses,
  ListLogFilesResult,
  ReadLogFileResult,
  ChatLogMeta,
  ChatLogTurnPayload,
  ExportHtreeResult,
  ImportHtreeResult,
  PingDataPayload,
  PingLogFilePayload,
  SnmpConfig,
  SnmpDataPayload,
  SnmpStatusPayload,
  FileServerEvent,
  FileServerProtocol,
  FirewallReport,
  LocalAddress,
  WebBrowserRect,
  WebBrowserClearDataOptions,
  WebBrowserNavState,
  WebBrowserHistoryState,
  WebBrowserAccel,
  WebBrowserZoomState,
  WebBrowserFocus,
  GcloudCacheSnapshot,
  GcpRefreshProgress,
  GcpVmActionEvent,
  IapVmStartPromptPayload,
  AIAuthStatus,
  AIModelInfo,
  AIChatResponseData,
  AIAuthResultPayload,
  ChatImage,
  CommandVerdict,
  UpdateInfo,
  ReleaseEntry,
  UpdaterDialogLang,
  UpdaterProgress,
  McpClientKind,
  McpRequest,
} from '../types/appTypes';

type AnyConfig =
  | SshConnectionConfig
  | TelnetConnectionConfig
  | SerialConnectionConfig
  | WslConnectionConfig
  | LocalConnectionConfig
  | GcloudIapConnectionConfig;

const CLIPBOARD_MAX_BYTES = 10 * 1024 * 1024;

/**
 * Check if a credential string is encrypted (DPAPI or SAFE format).
 */
export function isEncrypted(value: string): boolean {
  return value.startsWith('[DPAPI]') || value.startsWith('[SAFE]');
}

/**
 * Subscribe to an event addressed to THIS window only.
 *
 * The backend sends session-scoped prompts to the owning window with
 * `emit_to(label)`, but a bare `listen()` registers with target `Any`, and
 * Tauri delivers every event to an `Any` listener regardless of the address.
 * So a host-key prompt for a terminal in the main window also popped up in an
 * AI Chat window, where answering it failed (the prompt was already resolved)
 * and left a dialog that could not be dismissed.
 *
 * Scoping the listener to this webview window matches `emit_to(label)` for our
 * own label, and still receives a plain `emit` broadcast (the backend's
 * fallback when the owner is not yet known).
 */
function listenInThisWindow<T>(event: string, cb: (payload: T) => void): Promise<UnlistenFn> {
  return listen<T>(event, (e) => cb(e.payload), {
    target: { kind: 'WebviewWindow', label: WINDOW_LABEL },
  });
}

export const tauriService = {
  // -----------------------------------------------------------------------
  // Window identity (multi-window)
  // -----------------------------------------------------------------------

  /** This window's label, used to namespace per-window state. */
  windowLabel: WINDOW_LABEL,

  /** Open a new HoTTY window in the current process; resolves to its label. */
  async createWindow(): Promise<string> {
    return invoke<string>('create_window');
  },

  /**
   * Open a window that hosts only an AI Chat pane; resolves to its label
   * (`win-ai-N`). `bounds` is the user's remembered geometry in PHYSICAL
   * pixels; omit it to have the backend place the window beside this one at the
   * default chat-column size. Either way the backend fits the rectangle to an
   * attached monitor, so a position saved on a since-unplugged display still
   * opens somewhere reachable.
   */
  async createAiChatWindow(bounds?: WindowRect): Promise<string> {
    return invoke<string>('create_ai_chat_window', { bounds: bounds ?? null });
  },

  /** Labels of every window currently open in this process. */
  async listWindowLabels(): Promise<string[]> {
    return invoke<string[]>('list_window_labels');
  },

  /** Keep this window above every other application, or stop doing so. */
  async setAlwaysOnTop(onTop: boolean): Promise<void> {
    await invoke('set_window_always_on_top', { onTop });
  },

  /**
   * This window's current geometry in PHYSICAL pixels: OUTER position plus
   * INNER size — the same pair `createAiChatWindow` restores, so a save/restore
   * round trip does not drift by the window frame.
   */
  async getWindowRect(): Promise<WindowRect> {
    const w = getCurrentWebviewWindow();
    const [pos, size] = await Promise.all([w.outerPosition(), w.innerSize()]);
    return { x: pos.x, y: pos.y, width: size.width, height: size.height };
  },

  /**
   * Close this window for good.
   *
   * This is `destroy()`, not `close()`, on purpose. `close()` only *asks*: it
   * raises the same close-requested event the title-bar X does, and while an
   * {@link onCloseRequested} handler is registered Tauri lets that handler
   * decide. The handler always prevents the default (it owns the confirmation),
   * so a `close()` from inside it would re-enter the handler forever and the
   * window would never go away. `destroy()` skips the question; the backend's
   * `Destroyed` cleanup (session teardown, watch release) still runs.
   */
  async closeThisWindow(): Promise<void> {
    await getCurrentWebviewWindow().destroy();
  },

  /**
   * Run `handler` when the user tries to close this window, instead of closing.
   * The handler owns the decision: it must call {@link closeThisWindow} to let
   * the close through (that call destroys the window outright, so it never
   * re-enters this handler). Resolves to an unlisten function.
   */
  onCloseRequested(handler: () => void): Promise<UnlistenFn> {
    return getCurrentWebviewWindow().onCloseRequested((event) => {
      event.preventDefault();
      handler();
    });
  },

  /**
   * Broadcast a shared-store change to all windows (tagged with this window's
   * label as `origin`, which receivers use to ignore their own events).
   */
  async broadcastSharedChange(channel: string, payload: string): Promise<void> {
    await invoke('broadcast_shared_change', { channel, payload, origin: WINDOW_LABEL });
  },

  /** Subscribe to shared-store changes broadcast by other windows. */
  onSharedStoreChanged(
    cb: (p: { channel: string; payload: string; origin: string }) => void,
  ): Promise<UnlistenFn> {
    return listen<{ channel: string; payload: string; origin: string }>(
      'shared-store-changed',
      (e) => cb(e.payload),
    );
  },

  // -----------------------------------------------------------------------
  // Session management
  // -----------------------------------------------------------------------

  async connectSession(
    sessionId: string,
    protocol: ProtocolId,
    config: AnyConfig,
    loggingEnabled: boolean,
    loggingPath: string,
  ): Promise<void> {
    await invoke('connect_session', { sessionId, protocol, config, loggingEnabled, loggingPath });
  },

  async disconnectSession(sessionId: string): Promise<void> {
    await invoke('disconnect_session', { sessionId });
  },

  /**
   * List every live session across ALL windows in the process (the backend
   * enabler for cross-window AI linking). `sendInput` and the watch buffer are
   * keyed by global session id, so any returned session can be driven.
   */
  async listAllSessions(): Promise<SessionInfo[]> {
    return invoke<SessionInfo[]>('list_all_sessions');
  },

  /**
   * Transfer ownership of AI worker sessions to THIS window, and resolve to the
   * ids actually taken. Used when a conversation moves between windows: without
   * it the workers stay owned by the window the chat left, and closing that
   * window would disconnect terminals the conversation still uses.
   *
   * The backend accepts only `h-` worker ids that actually exist, so the
   * resolved list — not the requested one — is the truth about what moved.
   */
  async adoptSessions(sessionIds: string[]): Promise<string[]> {
    return invoke<string[]>('adopt_sessions', { sessionIds });
  },

  async sendInput(sessionId: string, data: string): Promise<void> {
    await invoke('send_input', { sessionId, data });
  },

  async resize(sessionId: string, cols: number, rows: number): Promise<void> {
    await invoke('term_resize', { sessionId, cols, rows });
  },

  async updateSessionLogging(loggingEnabled: boolean, loggingPath: string): Promise<void> {
    await invoke('update_session_logging', { loggingEnabled, loggingPath });
  },

  // -----------------------------------------------------------------------
  // MCP bridge (ADR-028)
  // -----------------------------------------------------------------------

  /** Start or stop the pipe server MCP clients reach HoTTY through. */
  async mcpSetEnabled(enabled: boolean): Promise<void> {
    await invoke('mcp_set_enabled', { enabled });
  },

  /** The text that registers this exe with `client`, in that client's config format. */
  async mcpClientConfig(client: McpClientKind): Promise<string> {
    return invoke<string>('mcp_client_config', { client });
  },

  /** Number of MCP clients connected right now. */
  async mcpClientCount(): Promise<number> {
    return invoke<number>('mcp_client_count');
  },

  /** Answer an `mcp-request` this window received. */
  async mcpReply(requestId: number, answer: { result: unknown } | { error: string }): Promise<void> {
    await invoke('mcp_reply', {
      requestId,
      result: 'result' in answer ? answer.result : null,
      error: 'error' in answer ? answer.error : null,
    });
  },

  /** Calls the backend routes to THIS window (the owner of the tab). */
  onMcpRequest(cb: (req: McpRequest) => void): Promise<UnlistenFn> {
    return listenInThisWindow<McpRequest>('mcp-request', cb);
  },

  /**
   * A call routed to THIS window was abandoned before it was answered (its
   * client hung up, or it timed out). Payload: its request id.
   */
  onMcpRequestCancelled(cb: (requestId: number) => void): Promise<UnlistenFn> {
    return listenInThisWindow<number>('mcp-request-cancelled', cb);
  },

  /** The connected-client count, whenever it changes (broadcast). */
  onMcpClients(cb: (count: number) => void): Promise<UnlistenFn> {
    return listen<number>('mcp-clients', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // AI watch buffer (app-global, keyed by session id — see Phase 5)
  // -----------------------------------------------------------------------

  /** Enable/disable backend AI-watch capture for a session. */
  async setWatching(sessionId: string, watching: boolean, limit: number): Promise<void> {
    await invoke('set_watching', { sessionId, watching, limit });
  },

  /** Peek a session's watch buffer without clearing it (auto-exec poll). */
  async getWatchBuffer(sessionId: string): Promise<string> {
    return invoke<string>('get_watch_buffer', { sessionId });
  },

  /** Read and clear a session's watch buffer (read-once for the AI prompt). */
  async takeWatchBuffer(sessionId: string): Promise<string> {
    return invoke<string>('take_watch_buffer', { sessionId });
  },

  /** Clear a session's watch buffer without disabling watching. */
  async clearWatchBuffer(sessionId: string): Promise<void> {
    await invoke('clear_watch_buffer', { sessionId });
  },

  // -----------------------------------------------------------------------
  // Clipboard
  // -----------------------------------------------------------------------

  async writeClipboard(text: string): Promise<void> {
    if (typeof text !== 'string' || text.length === 0) return;
    if (text.length > CLIPBOARD_MAX_BYTES) return;
    await clipboardWriteText(text);
  },

  async readClipboard(): Promise<string> {
    const v = await clipboardReadText();
    return v ?? '';
  },

  // -----------------------------------------------------------------------
  // SSH host key
  // -----------------------------------------------------------------------

  async respondSshHostKey(
    sessionId: string,
    accept: boolean,
    remember: boolean
  ): Promise<void> {
    await invoke('ssh_host_key_response', { sessionId, accept, remember });
  },

  // -----------------------------------------------------------------------
  // System / utilities
  // -----------------------------------------------------------------------

  async listSerialPorts(): Promise<SerialPortInfo[]> {
    return invoke<SerialPortInfo[]>('list_serial_ports');
  },

  async listWslDistributions(): Promise<string[]> {
    return invoke<string[]>('list_wsl_distributions');
  },

  async detectGitBash(): Promise<string | null> {
    return invoke<string | null>('detect_git_bash');
  },

  async listSystemFonts(): Promise<FontInfo[]> {
    return invoke<FontInfo[]>('list_system_fonts');
  },

  async focusWindow(): Promise<void> {
    await invoke('focus_window');
  },

  async openDebugLogFolder(): Promise<void> {
    await invoke('open_debug_log_folder');
  },

  // -----------------------------------------------------------------------
  // Themes
  // -----------------------------------------------------------------------

  async getThemes(): Promise<Record<string, Theme>> {
    return invoke<Record<string, Theme>>('get_themes');
  },

  async saveCustomTheme(themeKey: string, themeData: Theme): Promise<SaveThemeResult> {
    return invoke<SaveThemeResult>('save_custom_theme', { themeKey, themeData });
  },

  async deleteCustomTheme(themeKey: string): Promise<SaveThemeResult> {
    return invoke<SaveThemeResult>('delete_custom_theme', { themeKey });
  },

  // -----------------------------------------------------------------------
  // Third-party licenses
  // -----------------------------------------------------------------------

  async getThirdPartyLicenses(): Promise<ThirdPartyLicenses> {
    return invoke<ThirdPartyLicenses>('get_third_party_licenses');
  },

  // -----------------------------------------------------------------------
  // SSH algorithms
  // -----------------------------------------------------------------------

  async getSshAlgorithms(): Promise<SshAlgorithms> {
    return invoke<SshAlgorithms>('get_ssh_algorithms');
  },

  async saveSshAlgorithms(algorithms: SshAlgorithms): Promise<boolean> {
    return invoke<boolean>('save_ssh_algorithms', { algorithms });
  },

  // -----------------------------------------------------------------------
  // SSH keys
  // -----------------------------------------------------------------------

  /**
   * List the keys in `~/.ssh`. A missing folder comes back as an empty list;
   * `available: false` means there is nowhere safe to keep keys at all.
   */
  async listSshKeys(): Promise<SshKeyListResult> {
    return invoke<SshKeyListResult>('list_ssh_keys');
  },

  /**
   * Generate a key pair. The passphrase is a separate argument rather than a
   * field on `req`, so the request object carries no secret and stays safe to
   * log or inspect. Pass null for an unprotected key.
   */
  async generateSshKey(
    req: GenerateSshKeyRequest,
    passphrase: string | null,
  ): Promise<SshKeyInfo> {
    return invoke<SshKeyInfo>('generate_ssh_key', { req, passphrase });
  },

  /** The single-line public key. There is deliberately no private counterpart. */
  async readSshPublicKey(name: string): Promise<string> {
    return invoke<string>('read_ssh_public_key', { name });
  },

  /**
   * Save the public key through a native dialog. The chosen path stays in the
   * backend. Resolves false when the user cancels.
   */
  async exportSshPublicKey(name: string): Promise<boolean> {
    return invoke<boolean>('export_ssh_public_key', { name });
  },

  async openSshKeyFolder(): Promise<void> {
    await invoke('open_ssh_key_folder');
  },

  /**
   * Delete a key HoTTY generated. `expectedFingerprint` is what the caller
   * believes it is deleting; the backend refuses unless it matches both the
   * ledger and the file on disk.
   */
  async deleteSshKey(name: string, expectedFingerprint: string): Promise<void> {
    await invoke('delete_ssh_key', { name, expectedFingerprint });
  },

  // -----------------------------------------------------------------------
  // Log viewer
  // -----------------------------------------------------------------------

  async listLogFiles(folderPath: string): Promise<ListLogFilesResult> {
    return invoke<ListLogFilesResult>('list_log_files', { folderPath });
  },

  async readLogFile(filePath: string): Promise<ReadLogFileResult> {
    return invoke<ReadLogFileResult>('read_log_file', { filePath });
  },

  // -----------------------------------------------------------------------
  // AI chat logging (markdown transcripts, same folder as session logs)
  // -----------------------------------------------------------------------

  /**
   * Append conversation turns to `logKey`'s transcript, creating the file on
   * the first call. Rejects if `logDir` is not in the dialog-attested
   * allow-list that also gates terminal session logging.
   */
  async aiChatLogAppend(
    logKey: string,
    logDir: string,
    meta: ChatLogMeta,
    turns: ChatLogTurnPayload[],
  ): Promise<void> {
    await invoke('ai_chat_log_append', { logKey, logDir, meta, turns });
  },

  /** Forget `logKey` so the next append starts a fresh transcript file. */
  async aiChatLogClose(logKey: string): Promise<void> {
    await invoke('ai_chat_log_close', { logKey });
  },

  // -----------------------------------------------------------------------
  // Host tree import/export
  // -----------------------------------------------------------------------

  /** `includeSecrets`: carry logins (opened from DPAPI, protected by `password`) or leave them out. */
  async exportHtree(data: string, password: string, includeSecrets: boolean): Promise<ExportHtreeResult> {
    return invoke<ExportHtreeResult>('export_htree', { data, password, includeSecrets });
  },

  async selectImportFile(): Promise<string | null> {
    return invoke<string | null>('select_import_file');
  },

  async decryptImportFile(password: string): Promise<ImportHtreeResult> {
    return invoke<ImportHtreeResult>('decrypt_import_file', { password });
  },

  async migrateHostTreeCredentials(treeJson: string): Promise<string> {
    return invoke<string>('migrate_host_tree_credentials', { treeJson });
  },

  // -----------------------------------------------------------------------
  // DPAPI encryption
  // -----------------------------------------------------------------------

  async dpapiEncrypt(plaintext: string): Promise<string> {
    return invoke<string>('dpapi_encrypt', { plaintext });
  },

  async dpapiDecrypt(ciphertext: string): Promise<string> {
    return invoke<string>('dpapi_decrypt', { ciphertext });
  },

  async dpapiEncryptBatch(values: string[]): Promise<string[]> {
    return invoke<string[]>('dpapi_encrypt_batch', { values });
  },

  async dpapiDecryptBatch(values: string[]): Promise<string[]> {
    return invoke<string[]>('dpapi_decrypt_batch', { values });
  },

  // -----------------------------------------------------------------------
  // Logging
  // -----------------------------------------------------------------------

  async logDebug(level: string, category: string, message: string): Promise<void> {
    await invoke('log_debug', { level, category, message: redactSensitive(message) });
  },

  // -----------------------------------------------------------------------
  // File dialogs
  // -----------------------------------------------------------------------

  /**
   * Pick a pane background. The backend copies the file into the app folder
   * and returns the `hottybg` URL to load it from; null when cancelled.
   */
  async selectImage(): Promise<string | null> {
    return invoke<string | null>('select_image');
  },

  async selectFolder(): Promise<string | null> {
    return invoke<string | null>('select_folder');
  },

  /**
   * Native single-file picker. Unlike the pickers above there is no backend
   * command behind this one — it is the `plugin-dialog` API directly — but it is
   * wrapped here anyway so components never import a Tauri API themselves
   * (ADR-004). Returns null when the user cancels.
   */
  async selectFile(title: string): Promise<string | null> {
    const selected = await dialogOpen({ multiple: false, directory: false, title });
    return typeof selected === 'string' ? selected : null;
  },

  async confirmLogDir(path: string): Promise<boolean> {
    return invoke<boolean>('confirm_log_dir', { path });
  },

  // -----------------------------------------------------------------------
  // Ping monitor
  // -----------------------------------------------------------------------

  async pingMonitorStart(
    sessionId: string,
    targets: string[],
    intervalMs: number,
    loggingEnabled: boolean,
    loggingPath: string
  ): Promise<void> {
    await invoke('ping_monitor_start', { sessionId, targets, intervalMs, loggingEnabled, loggingPath });
  },

  async pingMonitorStop(sessionId: string): Promise<void> {
    await invoke('ping_monitor_stop', { sessionId });
  },

  async pingMonitorUpdateTargets(sessionId: string, targets: string[]): Promise<void> {
    await invoke('ping_monitor_update_targets', { sessionId, targets });
  },

  async pingMonitorUpdateInterval(sessionId: string, intervalMs: number): Promise<void> {
    await invoke('ping_monitor_update_interval', { sessionId, intervalMs });
  },

  onPingMonitorData(cb: (p: PingDataPayload) => void): Promise<UnlistenFn> {
    return listen<PingDataPayload>('ping-monitor-data', (e) => cb(e.payload));
  },

  onPingMonitorLogFile(cb: (p: PingLogFilePayload) => void): Promise<UnlistenFn> {
    return listen<PingLogFilePayload>('ping-monitor-log-file', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // Interface traffic watcher (SNMP)
  // -----------------------------------------------------------------------

  /** Start (or restart) polling. Calling it again for the same pane replaces
   *  the running watcher, which is also how the target device is changed. */
  async snmpWatcherStart(paneId: string, config: SnmpConfig, intervalMs: number): Promise<void> {
    await invoke('snmp_watcher_start', { paneId, config, intervalMs });
  },

  async snmpWatcherStop(paneId: string): Promise<void> {
    await invoke('snmp_watcher_stop', { paneId });
  },

  async snmpWatcherUpdateInterval(paneId: string, intervalMs: number): Promise<void> {
    await invoke('snmp_watcher_update_interval', { paneId, intervalMs });
  },

  onSnmpWatcherData(cb: (p: SnmpDataPayload) => void): Promise<UnlistenFn> {
    return listen<SnmpDataPayload>('snmp-watcher-data', (e) => cb(e.payload));
  },

  onSnmpWatcherStatus(cb: (p: SnmpStatusPayload) => void): Promise<UnlistenFn> {
    return listen<SnmpStatusPayload>('snmp-watcher-status', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // File server (TFTP / SFTP)
  // -----------------------------------------------------------------------

  async fileServerTftpStart(
    serverId: string,
    bindAddr: string,
    port: number,
    rootDir: string,
    allowWrite: boolean
  ): Promise<void> {
    await invoke('file_server_tftp_start', { serverId, bindAddr, port, rootDir, allowWrite });
  },

  async fileServerTftpStop(serverId: string): Promise<void> {
    await invoke('file_server_tftp_stop', { serverId });
  },

  async fileServerSftpStart(
    serverId: string,
    bindAddr: string,
    port: number,
    rootDir: string,
    username: string,
    password: string,
    allowWrite: boolean
  ): Promise<void> {
    await invoke('file_server_sftp_start', {
      serverId,
      bindAddr,
      port,
      rootDir,
      username,
      password,
      allowWrite,
    });
  },

  async fileServerSftpStop(serverId: string): Promise<void> {
    await invoke('file_server_sftp_stop', { serverId });
  },

  async fileServerFirewallStatus(
    protocol: FileServerProtocol,
    port: number
  ): Promise<FirewallReport> {
    return invoke<FirewallReport>('file_server_firewall_status', { protocol, port });
  },

  async fileServerFirewallAllow(protocol: FileServerProtocol, port: number): Promise<void> {
    await invoke('file_server_firewall_allow', { protocol, port });
  },

  /** This PC's IPv4 addresses, the one on the default route first. */
  async fileServerLocalAddresses(): Promise<LocalAddress[]> {
    return invoke<LocalAddress[]>('file_server_local_addresses');
  },

  onFileServerEvent(cb: (p: FileServerEvent) => void): Promise<UnlistenFn> {
    return listen<FileServerEvent>('file-server-event', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // Web browser pane (embedded native webview)
  // -----------------------------------------------------------------------

  async webBrowserCreate(
    paneId: string,
    url: string,
    rect: WebBrowserRect,
    zoom: number,
  ): Promise<void> {
    await invoke('web_browser_create', { paneId, url, rect, zoom });
  },

  async webBrowserNavigate(paneId: string, url: string): Promise<void> {
    await invoke('web_browser_navigate', { paneId, url });
  },

  async webBrowserCurrentUrl(paneId: string): Promise<string | null> {
    return invoke<string | null>('web_browser_current_url', { paneId });
  },

  async webBrowserBack(paneId: string): Promise<void> {
    await invoke('web_browser_back', { paneId });
  },

  async webBrowserForward(paneId: string): Promise<void> {
    await invoke('web_browser_forward', { paneId });
  },

  async webBrowserReload(paneId: string): Promise<void> {
    await invoke('web_browser_reload', { paneId });
  },

  async webBrowserStop(paneId: string): Promise<void> {
    await invoke('web_browser_stop', { paneId });
  },

  async webBrowserSetBounds(paneId: string, rect: WebBrowserRect): Promise<void> {
    await invoke('web_browser_set_bounds', { paneId, rect });
  },

  async webBrowserSetVisible(paneId: string, visible: boolean): Promise<void> {
    await invoke('web_browser_set_visible', { paneId, visible });
  },

  async webBrowserDestroy(paneId: string): Promise<void> {
    await invoke('web_browser_destroy', { paneId });
  },

  /** Set the pane's webview zoom (percentage; clamped server-side to 25–500). */
  async webBrowserSetZoom(paneId: string, zoom: number): Promise<void> {
    await invoke('web_browser_set_zoom', { paneId, zoom });
  },

  /** Clear the selected categories of browsing data (cookies/site data, cache,
   *  history, saved passwords, autofill) for the embedded browser. HoTTY's own
   *  settings and bookmarks (localStorage in the shared profile) are preserved. */
  async webBrowserClearBrowsingData(
    paneId: string,
    options: WebBrowserClearDataOptions,
  ): Promise<void> {
    await invoke('web_browser_clear_browsing_data', { paneId, options });
  },

  /** Export the whole bookmark tree to a user-chosen JSON file (native save
   *  dialog on the backend). Resolves false if the user cancels. */
  async webBrowserExportBookmarks(data: string): Promise<boolean> {
    return invoke<boolean>('web_browser_export_bookmarks', { data });
  },

  /** Pick a bookmarks JSON file (native open dialog) and return its raw text,
   *  or null if the user cancels. Shape validation happens client-side. */
  async webBrowserImportBookmarks(): Promise<string | null> {
    return invoke<string | null>('web_browser_import_bookmarks');
  },

  onWebBrowserNavState(cb: (p: WebBrowserNavState) => void): Promise<UnlistenFn> {
    return listen<WebBrowserNavState>('web-browser-nav-state', (e) => cb(e.payload));
  },

  onWebBrowserHistoryState(cb: (p: WebBrowserHistoryState) => void): Promise<UnlistenFn> {
    return listen<WebBrowserHistoryState>('web-browser-history-state', (e) => cb(e.payload));
  },

  onWebBrowserAccel(cb: (p: WebBrowserAccel) => void): Promise<UnlistenFn> {
    return listen<WebBrowserAccel>('web-browser-accel', (e) => cb(e.payload));
  },

  onWebBrowserZoomState(cb: (p: WebBrowserZoomState) => void): Promise<UnlistenFn> {
    return listen<WebBrowserZoomState>('web-browser-zoom-state', (e) => cb(e.payload));
  },

  onWebBrowserFocus(cb: (p: WebBrowserFocus) => void): Promise<UnlistenFn> {
    return listen<WebBrowserFocus>('web-browser-focus', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // GCE IAP Tunnel
  // -----------------------------------------------------------------------

  /** Launch `gcloud auth login` (browser OAuth). Fire-and-forget; the user
   *  completes login in the browser, then refreshes the GCP pane. */
  async gceIapRunAuthLogin(): Promise<void> {
    return invoke<void>('gce_iap_run_auth_login');
  },

  /** Subscribe to the backend's "VM is stopped — ask the user before starting" prompt. */
  onIapVmStartPrompt(cb: (p: IapVmStartPromptPayload) => void): Promise<UnlistenFn> {
    return listenInThisWindow<IapVmStartPromptPayload>('iap-vm-start-prompt', cb);
  },

  /** Deliver the user's response to a pending VM-start prompt. */
  async gceIapRespondVmStart(sessionId: string, approved: boolean): Promise<void> {
    await invoke('gce_iap_respond_vm_start', { sessionId, approved });
  },

  /** Read the current GCP discovery cache (never triggers a fetch). */
  async gceIapGetCache(): Promise<GcloudCacheSnapshot> {
    return invoke<GcloudCacheSnapshot>('gce_iap_get_cache');
  },

  /**
   * Force-refresh the GCP discovery cache. Emits `gcp-refresh-progress` events
   * during the run and `gcp-cache-updated` on completion. Returns the final
   * snapshot.
   */
  async gceIapRefreshCache(): Promise<GcloudCacheSnapshot> {
    return invoke<GcloudCacheSnapshot>('gce_iap_refresh_cache');
  },

  /**
   * Start a stopped GCE instance. Resolves as soon as the backend registers the
   * action — it does NOT wait for gcloud. Transitions, the final status, and any
   * failure arrive via `onGcpVmAction`, and each is written into the GCP cache.
   * Rejects only when the action was never registered (invalid identifiers, or
   * one already in flight for this VM).
   */
  async gceIapStartInstance(project: string, zone: string, instance: string): Promise<void> {
    await invoke('gce_iap_start_instance', { project, zone, instance });
  },

  /** Stop a running GCE instance. Same contract as `gceIapStartInstance`. */
  async gceIapStopInstance(project: string, zone: string, instance: string): Promise<void> {
    await invoke('gce_iap_stop_instance', { project, zone, instance });
  },

  /**
   * Every VM Start/Stop currently in flight. Called on mount so the pane can
   * re-adopt actions started before it existed — a Start issued and then
   * "abandoned" by closing the session dialog keeps running in the backend.
   */
  async gceIapListVmActions(): Promise<GcpVmActionEvent[]> {
    return invoke<GcpVmActionEvent[]>('gce_iap_list_vm_actions');
  },

  /** Subscribe to GCP cache refresh progress updates. */
  onGcpRefreshProgress(cb: (p: GcpRefreshProgress) => void): Promise<UnlistenFn> {
    return listen<GcpRefreshProgress>('gcp-refresh-progress', (e) => cb(e.payload));
  },

  /** Subscribe to "cache refresh completed" notifications. */
  onGcpCacheUpdated(cb: () => void): Promise<UnlistenFn> {
    return listen<void>('gcp-cache-updated', () => cb());
  },

  /** Subscribe to tracked VM Start/Stop progress (broadcast to every window). */
  onGcpVmAction(cb: (e: GcpVmActionEvent) => void): Promise<UnlistenFn> {
    return listen<GcpVmActionEvent>('gcp-vm-action', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // App info
  // -----------------------------------------------------------------------

  async getAppVersion(): Promise<string> {
    return getVersion();
  },

  async setWindowTitle(title: string): Promise<void> {
    await getCurrentWebviewWindow().setTitle(title);
  },

  /** Colour this window's native title bar (`#rrggbb`); null = system default. */
  async setTitleBarColors(background: string | null, text: string | null): Promise<void> {
    await invoke('set_title_bar_colors', { background, text });
  },

  /**
   * Open an external URL in the user's default app.
   *
   * Curated destinations (HoTTY's repo, gcloud install docs, GPL license,
   * Gemini OAuth) open immediately. Anything else triggers a native confirm
   * dialog on the backend before the URL is handed to the system opener.
   */
  async openExternal(url: string): Promise<void> {
    await invoke('open_external', { url });
  },

  // -----------------------------------------------------------------------
  // NetBox
  // -----------------------------------------------------------------------

  /**
   * Validate, probe, and save the token only if NetBox accepted it.
   *
   * A refused token comes back as a normal result (`authenticated: false`),
   * not an error — the caller needs to see which field is wrong.
   */
  async netboxConnect(baseUrl: string, token: string): Promise<NetboxProbeResult> {
    return invoke<NetboxProbeResult>('netbox_connect', { baseUrl, token });
  },

  /** Re-probe with the SAVED token. The renderer never holds it, so this is
   *  the only way to refresh the custom-field list after a restart. */
  async netboxProbe(baseUrl: string): Promise<NetboxProbeResult> {
    return invoke<NetboxProbeResult>('netbox_probe', { baseUrl });
  },

  /** Forget the token. The folders it created stay in the tree. */
  async netboxDisconnect(): Promise<void> {
    await invoke('netbox_disconnect');
  },

  async netboxHasToken(): Promise<boolean> {
    return invoke<boolean>('netbox_has_token');
  },

  /**
   * Fetch the Regions and Sites one sync needs, plus the IPAM prefixes when
   * `withPrefixes`. Off means the prefix listing is never requested — it is by
   * far the largest of the three, and a user with placement off should not pay
   * for it on every startup sync.
   */
  async netboxFetchSnapshot(
    baseUrl: string,
    siteIdField: string | null,
    withPrefixes: boolean,
  ): Promise<NetboxSnapshot> {
    return invoke<NetboxSnapshot>('netbox_fetch_snapshot', { baseUrl, siteIdField, withPrefixes });
  },

  // -----------------------------------------------------------------------
  // Updater
  // -----------------------------------------------------------------------

  async checkForUpdates(): Promise<UpdateInfo | null> {
    return invoke<UpdateInfo | null>('check_for_updates');
  },

  /** Every switchable release, newest first. `refresh` bypasses the 10-minute cache. */
  async listReleases(refresh = false): Promise<ReleaseEntry[]> {
    return invoke<ReleaseEntry[]>('updater_list_releases', { refresh });
  },

  /**
   * Switch to a release: confirm natively, download, verify, then exit so the
   * installer can run.
   *
   * Takes a tag and a dialog language — never a URL. The backend resolves the
   * tag against its own release list, which is what stops this command from
   * being pointed at an arbitrary download.
   */
  async installVersion(tag: string, lang: UpdaterDialogLang): Promise<void> {
    await invoke('updater_install_version', { tag, lang });
  },

  async cancelVersionInstall(): Promise<void> {
    await invoke('updater_cancel_install');
  },

  /** Download / verify progress for a version switch (broadcast to every window). */
  onUpdaterProgress(cb: (p: UpdaterProgress) => void): Promise<UnlistenFn> {
    return listen<UpdaterProgress>('updater-progress', (e) => cb(e.payload));
  },

  // -----------------------------------------------------------------------
  // Event listeners
  // -----------------------------------------------------------------------

  onSessionData(cb: (p: SessionDataPayload) => void): Promise<UnlistenFn> {
    return listen<SessionDataPayload>('session-data', (e) => cb(e.payload));
  },

  onSessionStatus(cb: (p: SessionStatusPayload) => void): Promise<UnlistenFn> {
    return listen<SessionStatusPayload>('session-status', (e) => cb(e.payload));
  },

  /** Coarse GCP/IAP connect-phase progress for the New Session dialog spinner. */
  onIapConnectProgress(
    cb: (p: IapConnectProgressPayload) => void
  ): Promise<UnlistenFn> {
    return listen<IapConnectProgressPayload>('iap-connect-progress', (e) =>
      cb(e.payload)
    );
  },

  onSessionPtySize(cb: (p: SessionPtySizePayload) => void): Promise<UnlistenFn> {
    return listen<SessionPtySizePayload>('session-pty-size', (e) => cb(e.payload));
  },

  onSessionError(cb: (p: SessionErrorPayload) => void): Promise<UnlistenFn> {
    return listen<SessionErrorPayload>('session-error', (e) => cb(e.payload));
  },

  onSshHostKeyPrompt(
    cb: (p: SshHostKeyPromptPayload) => void
  ): Promise<UnlistenFn> {
    return listenInThisWindow<SshHostKeyPromptPayload>('ssh-host-key-prompt', cb);
  },

  /**
   * Session-scoped warning emitted when an accepted SSH host key could not be
   * persisted to known_hosts (the key won't be remembered, so the user will be
   * re-prompted next connect). Payload is a human-readable English message.
   */
  onSshKnownHostsWarning(cb: (message: string) => void): Promise<UnlistenFn> {
    return listenInThisWindow<string>('ssh-known-hosts-warning', cb);
  },

  // -----------------------------------------------------------------------
  // AI
  // -----------------------------------------------------------------------

  async aiAuthStart(credentials: Record<string, unknown>): Promise<boolean> {
    return invoke<boolean>('ai_auth_start', { credentials });
  },

  async aiAuthAuto(credentials: Record<string, unknown>): Promise<boolean> {
    return invoke<boolean>('ai_auth_auto', { credentials });
  },

  async aiAuthStatus(): Promise<AIAuthStatus> {
    return invoke<AIAuthStatus>('ai_auth_status');
  },

  async aiAuthLogout(): Promise<void> {
    await invoke('ai_auth_logout');
  },

  async aiChatSend(
    sessionId: string,
    message: string,
    model: string,
    systemInstruction?: string,
    images?: ChatImage[],
  ): Promise<void> {
    const messageLen = message.length;
    const imageCount = images?.length ?? 0;
    const hasWatchPrefix = message.startsWith('[Watched Terminal Output')
      || message.startsWith('Terminal Output (Command:');
    // Log counts only — never the base64 image bytes.
    const sendInfo = `send-to-ai ${JSON.stringify({ paneId: sessionId, messageLen, imageCount, hasWatchPrefix })}`;
    console.debug(`[AIExec/info] ${sendInfo}`);
    Promise.resolve(invoke('log_debug', { level: 'info', category: 'AIExec', message: redactSensitive(sendInfo) })).catch(() => {});
    // Recorded before the invoke: the first event can arrive before it resolves.
    const requestId = newRequestId();
    noteRequest(sessionId, requestId);
    try {
      await invoke('ai_chat_send', {
        sessionId,
        message,
        model,
        systemInstruction: systemInstruction ?? null,
        images: images && images.length > 0 ? images : null,
        requestId,
      });
    } catch (e) {
      const errStr = typeof e === 'string' ? e : e instanceof Error ? e.message : String(e);
      const rejInfo = `ai-send-rejected ${JSON.stringify({ messageLen, imageCount, error: errStr })}`;
      console.warn(`[AIExec/warn] ${rejInfo}`);
      Promise.resolve(invoke('log_debug', { level: 'warn', category: 'AIExec', message: redactSensitive(rejInfo) })).catch(() => {});
      throw e;
    }
  },

  async aiChatCancel(sessionId: string): Promise<void> {
    await invoke('ai_chat_cancel', { sessionId });
  },

  async aiChatClear(sessionId: string): Promise<void> {
    await invoke('ai_chat_clear', { sessionId });
  },

  /**
   * One-shot command-safety classification (history-less). Used by the hybrid
   * auto-execution gate to judge whether a command modifies state. Rejects (and
   * the caller falls back to manual) when the provider is unauthenticated, the
   * call times out, or the provider doesn't support classification.
   */
  async aiClassifyCommand(command: string, model: string): Promise<CommandVerdict> {
    return invoke<CommandVerdict>('ai_classify_command', { command, model });
  },

  async aiListModels(): Promise<AIModelInfo[]> {
    return invoke<AIModelInfo[]>('ai_list_models');
  },

  async aiListLocations(): Promise<string[]> {
    return invoke<string[]>('ai_list_locations');
  },

  async aiSetProvider(providerId: string): Promise<void> {
    await invoke('ai_set_provider', { providerId });
  },

  async aiSetLocation(location: string): Promise<void> {
    await invoke('ai_set_location', { location });
  },

  async selectServiceAccountKeyFile(): Promise<string | null> {
    return invoke<string | null>('select_service_account_key_file');
  },

  // -----------------------------------------------------------------------
  // AI Event listeners
  // -----------------------------------------------------------------------

  onAiChatResponse(cb: (p: AIChatResponseData) => void): Promise<UnlistenFn> {
    return listen<AIChatResponseData>('ai-chat-response', (e) => cb(e.payload));
  },

  onAiAuthResult(cb: (p: AIAuthResultPayload) => void): Promise<UnlistenFn> {
    return listen<AIAuthResultPayload>('ai-auth-result', (e) => cb(e.payload));
  },

  /** Explicit logout broadcast (all windows). Distinct from a failed sign-in. */
  onAiAuthLogout(cb: () => void): Promise<UnlistenFn> {
    return listen<void>('ai-auth-logout', () => cb());
  },
};

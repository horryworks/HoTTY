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
import { WINDOW_LABEL } from '../utils/windowLabel';
import type {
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
  ExportHtreeResult,
  ImportHtreeResult,
  PingDataPayload,
  WhoisReport,
  PingLogFilePayload,
  SnmpConfig,
  SnmpDataPayload,
  SnmpStatusPayload,
  FileServerEvent,
  FileServerProtocol,
  FirewallReport,
  LocalAddress,
  GcloudCacheSnapshot,
  GcpRefreshProgress,
  GcpVmActionEvent,
  IapVmStartPromptPayload,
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
  // Whois Search
  // -----------------------------------------------------------------------

  /** Rejects with an error code; see `WhoisError` in `services/whois/mod.rs`. */
  whoisLookup(query: string): Promise<WhoisReport> {
    return invoke<WhoisReport>('whois_lookup', { query });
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
   * Curated destinations (HoTTY's repo, gcloud install docs, GPL license)
   * open immediately. Anything else triggers a native confirm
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
};

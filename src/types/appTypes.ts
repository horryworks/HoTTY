export type ProtocolId = 'ssh' | 'telnet' | 'serial' | 'wsl' | 'cmd' | 'powershell' | 'git-bash' | 'gcloud-iap';
export type FeatureId =
  | 'ai-chat'
  | 'log-viewer'
  | 'ping-monitor'
  | 'file-server'
  | 'web-browser'
  | 'interface-traffic';

export type Encoding = 'utf8' | 'shift_jis' | 'euc-jp';

export type LayoutMode = '1x1' | '1x2' | '2x1' | '2x2' | '2x3' | '3x2';

/** Which window edge the dock (the icon column plus the tab list) sits on. */
export type DockPosition = 'left' | 'right' | 'top' | 'bottom';

export type SessionStatus = 'connected' | 'disconnected';

export type SessionRecordStatus = SessionStatus | 'connecting' | 'error';

interface BaseConnectionConfig {
  host: string;
  port: number;
  username?: string;
  password?: string;
  encoding: Encoding;
  keepaliveIntervalSecs: number;
  connectTimeoutSecs: number;
  /**
   * Pin the terminal grid to the width sent in the initial pty-req/NAWS instead
   * of reflowing on window resize. For devices that latch the terminal width at
   * connect and ignore later window-change (e.g. Huawei USG/VRP), reflowing
   * desyncs wrapped-line editing. `undefined` = follow the global policy
   * (`fixedTerminalSizeMode`, whose 'auto' fingerprints the device from the SSH
   * ident). SSH/Telnet only. The backend ignores this field (it drives frontend
   * rendering, not the pty request).
   */
  fixedTerminalSize?: boolean;
}

export interface SshConnectionConfig extends BaseConnectionConfig {
  username: string;
  privateKeyPath?: string;
  privateKeyPassphrase?: string;
}

export type TelnetConnectionConfig = BaseConnectionConfig;

export interface GcloudIapConnectionConfig {
  project: string;
  zone: string;
  instance: string;
  encoding: Encoding;
  /** Auto-start the VM if it is stopped instead of prompting the user. */
  autoStart?: boolean;
  /** Explicit SSH login name. Omitted/blank lets the backend auto-detect it
   *  (gcloud `--dry-run`, then metadata/org-policy). Set this only when the
   *  VM provisions an account neither of those finds. */
  username?: string;
}

export interface IapVmStartPromptPayload {
  sessionId: string;
  project: string;
  zone: string;
  instance: string;
  currentStatus: string;
}

export interface SessionDataPayload {
  sessionId: string;
  data: string;
}

export interface SessionStatusPayload {
  sessionId: string;
  status: SessionStatus;
}

/**
 * Coarse connect-phase label emitted during the GCP/IAP pre-flight so the New
 * Session dialog can show live progress instead of a frozen-looking spinner.
 * `phase` is a stable key: 'resolving' | 'enrolling' | 'tunnel' | 'authenticating'.
 */
export interface IapConnectProgressPayload {
  sessionId: string;
  phase: string;
}

/**
 * The terminal size actually baked into the initial pty allocation (SSH pty-req /
 * Telnet initial NAWS), reported once per connect. A fixed-size session pins its
 * grid to this width — the device latched it and ignores later window-change.
 */
export interface SessionPtySizePayload {
  sessionId: string;
  cols: number;
  rows: number;
  /** True when the remote SSH ident names a device family known to latch the pty
   *  width and ignore later window-change (drives the global "auto" mode).
   *  Always false for Telnet, which has no ident to fingerprint. */
  deviceLatchesWidth: boolean;
}

/**
 * A window rectangle in PHYSICAL pixels: `x`/`y` are the OUTER position and
 * `width`/`height` the INNER size — the pair Tauri reports via
 * `outerPosition()` / `innerSize()` and restores via `set_position` /
 * `set_size`, so a save/restore round trip does not drift by the window frame.
 *
 * Physical throughout: monitors report physical pixels, so staying in one unit
 * avoids scale-factor bugs on mixed-DPI multi-monitor setups. Mirrors
 * `WindowRect` in `src-tauri/src/commands/window.rs`.
 */
export interface WindowRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A live session as seen across all windows (from `list_all_sessions`). */
export interface SessionInfo {
  sessionId: string;
  host: string;
  protocol: string;
  ownerLabel: string | null;
}

/**
 * A session offered in the AI Chat link picker — either local to this window or
 * owned by another window (cross-window AI linking). `isLocal` drives grouping;
 * `status` is 'connected' for remote sessions (they come from `list_all_sessions`,
 * which only returns live sessions).
 */
export interface LinkableSession {
  sessionId: string;
  displayName: string;
  ownerLabel: string;
  isLocal: boolean;
  status: string;
  /** True for an AI worker session (no tab / xterm in this window; see
   *  `WORKER_SESSION_PREFIX`). Drives the tray chip variant and the AI prompt. */
  headless?: boolean;
  /** Connection target host, when known locally (SSH/Telnet/worker). Lets the
   *  AI prompt list terminals by address so a duplicate connection is avoided. */
  host?: string;
}

export interface SessionErrorPayload {
  sessionId: string;
  error: string;
}

/** Pane body rectangle reported to the backend (physical pixels, window-relative). */
export interface WebBrowserRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Which categories of browsing data to clear (see the Clear Browsing Data
 *  modal). Mirrors `ClearDataOptions` on the backend. localStorage is never an
 *  option: the embedded browser shares its WebView2 profile with HoTTY's own UI,
 *  whose settings/bookmarks live in localStorage, so it is always preserved. */
export interface WebBrowserClearDataOptions {
  /** Cookies + other site storage (IndexedDB, service workers, etc.), excluding
   *  localStorage. Clearing this logs the user out of sites. */
  cookiesAndSiteData: boolean;
  /** Cached images and files (HTTP disk cache). */
  cache: boolean;
  /** Browsing + download history. */
  history: boolean;
  /** Passwords saved by WebView2's autosave. */
  passwords: boolean;
  /** General autofill form data. */
  autofill: boolean;
}

/** Navigation state pushed from the embedded webview (address-bar sync). */
export interface WebBrowserNavState {
  paneId: string;
  url: string;
  loading: boolean;
}

/** Back/forward availability pushed from the embedded webview (WebView2
 *  HistoryChanged). Separate from nav-state so it never disturbs the loading
 *  spinner. Windows-only; on other platforms the buttons stay disabled. */
export interface WebBrowserHistoryState {
  paneId: string;
  canGoBack: boolean;
  canGoForward: boolean;
}

/** A browser action triggered by an accelerator key pressed while the native
 *  webview (not the HTML chrome) had focus — bridged from WebView2's
 *  AcceleratorKeyPressed so shortcuts work over the page too. */
export interface WebBrowserAccel {
  paneId: string;
  action: 'back' | 'forward' | 'reload' | 'focus-address';
}

/** Current zoom level (percent) pushed from the embedded webview whenever it
 *  changes — via the toolbar stepper or WebView2's built-in Ctrl+± / Ctrl+wheel
 *  (WebView2 ZoomFactorChanged). Keeps the `%` display and per-pane store in sync.
 *  Windows-only; on other platforms zoom is a no-op and no events arrive. */
export interface WebBrowserZoomState {
  paneId: string;
  zoom: number;
}

/** Pushed when the native webview gains focus (WebView2 GotFocus) — i.e. the
 *  user clicked or tabbed into the page. Page clicks never reach the DOM, so
 *  this is the renderer's only signal to move pane focus to the browser pane. */
export interface WebBrowserFocus {
  paneId: string;
}

export interface SshHostKeyPromptPayload {
  sessionId: string;
  host: string;
  port: number;
  keyType: string;
  fingerprint: string;
  kind: 'new' | 'changed';
}

export interface PromptPattern {
  id: string;
  name: string;
  pattern: string;
}

export type ThemeId = string;
export type BuiltInThemeId = 'dark' | 'medium' | 'light';

/** UI display language (i18n). Distinct from the AI response language. */
export type LanguageId = 'en' | 'ja' | 'zh-CN' | 'zh-TW' | 'ko' | 'ru' | 'es' | 'fr';

export interface ThemeTerminalColors {
  foreground: string;
  background: string;
  backgroundInactive: string;
  paneBackground: string;
}

export interface Theme {
  name: string;
  variables: Record<string, string>;
  terminal: ThemeTerminalColors;
}

export interface SerialPortInfo {
  path: string;
  displayName: string;
}

export interface FontInfo {
  family: string;
}

export interface SerialConnectionConfig {
  path: string;
  baudRate: number;
  dataBits: string;
  parity: string;
  stopBits: string;
  flowControl: string;
  encoding: Encoding;
}

export interface WslConnectionConfig {
  distribution?: string;
  encoding: Encoding;
}

export interface LocalConnectionConfig {
  shellType: 'cmd' | 'powershell' | 'git-bash';
  shellPath?: string;
  encoding: Encoding;
}

interface AlgorithmEntry {
  name: string;
  enabled: boolean;
}

export type SshAlgorithms = Record<string, AlgorithmEntry[]>;

export interface SaveThemeResult {
  success: boolean;
  error?: string;
}

/** One bundled third-party dependency in the attribution manifest. */
interface LicenseEntry {
  name: string;
  version: string;
  /** "npm" | "rust" */
  ecosystem: string;
  /** SPDX expression or best-effort license name. */
  license: string;
  repository?: string;
  licenseText?: string;
}

export interface ThirdPartyLicenses {
  generatedAt?: string;
  counts?: { npm: number; rust: number; total: number };
  packages: LicenseEntry[];
}

export interface LogFile {
  name: string;
  path: string;
  mtime: number;
  size: number;
}

export interface ListLogFilesResult {
  files?: LogFile[];
  error?: string;
}

export interface ReadLogFileResult {
  content?: string;
  error?: string;
}

/** What `decrypt_import_file` returns: the tree, sealed for this PC. */
export interface ImportHtreeResult {
  data: string;
  /** Logins locked to another PC's encryption, left out of `data`. */
  unreadable: number;
}

export interface ExportHtreeResult {
  success: boolean;
  error?: string;
}

// ---------------------------------------------------------------------------
// Ping Monitor
// ---------------------------------------------------------------------------

export interface PingResult {
  target: string;
  status: string;
  rtt: number | null;
  ttl: number | null;
  timestamp: string;
}

export interface PingDataPayload {
  sessionId: string;
  results: PingResult[];
}

export interface PingLogFilePayload {
  sessionId: string;
  fileName: string;
}

// ---------------------------------------------------------------------------
// Interface Traffic Watcher (SNMP)
// ---------------------------------------------------------------------------
// Mirrors `src-tauri/src/services/snmp/{config,payload}.rs`. Every optional
// field is genuinely absent rather than null: the Rust payloads use
// `skip_serializing_if = "Option::is_none"` to keep a 200-port snapshot small.

export type SnmpVersion = 'v2c' | 'v3';
export type SnmpSecurityLevel = 'noAuthNoPriv' | 'authNoPriv' | 'authPriv';
export type SnmpAuthProtocol = 'md5' | 'sha1' | 'sha224' | 'sha256' | 'sha384' | 'sha512';
export type SnmpPrivProtocol = 'des' | 'aes128' | 'aes192' | 'aes256';

/** The connection settings the pane sends to the backend. */
export interface SnmpConfig {
  host: string;
  port: number;
  version: SnmpVersion;
  /** v2c only. */
  community?: string;
  /** v3 only. */
  username?: string;
  securityLevel?: SnmpSecurityLevel;
  authProtocol?: SnmpAuthProtocol;
  authPassword?: string;
  privProtocol?: SnmpPrivProtocol;
  privPassword?: string;
  /** v3 context name; empty/omitted means the default context. */
  contextName?: string;
  timeoutMs?: number;
  retries?: number;
}

/** Ping Monitor targets and interval, kept so a new pane starts where the last one left off. */
export interface PingMonitorConfig {
  targets: string[];
  intervalMs: number;
}

/**
 * A device the Interface Traffic pane has connected to, newest first. Secrets
 * are only present when `remember` is on, and are always DPAPI-encrypted.
 */
export interface SnmpSavedDevice {
  host: string;
  port: number;
  version: SnmpVersion;
  username: string;
  securityLevel: SnmpSecurityLevel;
  authProtocol: SnmpAuthProtocol;
  privProtocol: SnmpPrivProtocol;
  contextName: string;
  intervalMs: number;
  remember: boolean;
  /** The device's sysName from the last poll, shown on its button. */
  sysName?: string;
  community?: string;
  authPassword?: string;
  privPassword?: string;
}

/** One interface row in the live table. */
export interface SnmpIfRow {
  ifIndex: number;
  /** ifName — absent on agents without ifXTable. */
  name?: string;
  /** ifDescr. */
  descr?: string;
  /** ifAlias — the operator's description. */
  alias?: string;
  /** Raw IF-MIB enums; the pane maps them to translated labels. */
  adminStatus?: number;
  operStatus?: number;
  speedMbps?: number;
  /** Rates are absent until the second poll, and after a counter reset. */
  bpsIn?: number;
  bpsOut?: number;
  ppsIn?: number;
  ppsOut?: number;
  utilInPct?: number;
  utilOutPct?: number;
  inErrors?: number;
  outErrors?: number;
  inDiscards?: number;
  outDiscards?: number;
  inErrorsDelta?: number;
  outErrorsDelta?: number;
  inDiscardsDelta?: number;
  outDiscardsDelta?: number;
  /** The device's counters restarted between this poll and the last one. */
  discontinuity: boolean;
}

export type SnmpPollStatus = 'ok' | 'degraded' | 'error';
/** `hc` = 64-bit ifXTable counters, `legacy` = 32-bit ifTable fallback. */
export type SnmpCounterWidth = 'hc' | 'legacy';

export interface SnmpDataPayload {
  paneId: string;
  timestamp: string;
  status: SnmpPollStatus;
  error?: string;
  sysName?: string;
  sysUptimeSecs?: number;
  counterWidth: SnmpCounterWidth;
  /** How long the cycle took — surfaces a chassis outgrowing the interval. */
  pollMs: number;
  /** Interval actually in effect, after clamping and failure backoff. */
  intervalMs: number;
  /** Set when the rows are carried over from an earlier successful poll. */
  staleForMs?: number;
  interfaces: SnmpIfRow[];
}

export type SnmpWatcherStatusState = 'connecting' | 'running' | 'stopped' | 'error';

export interface SnmpStatusPayload {
  paneId: string;
  state: SnmpWatcherStatusState;
  message?: string;
  timestamp: string;
}

// ---------------------------------------------------------------------------
// File Server (TFTP / SFTP)
// ---------------------------------------------------------------------------

export type FileServerProtocol = 'tftp' | 'sftp';

/** Mirrors the Rust `FirewallStatus` enum (serde camelCase). */
export type FirewallStatus = 'allowed' | 'blocked' | 'unknown' | 'notApplicable';

/** Mirrors the Rust `FirewallReason` enum — why the status is what it is. */
export type FirewallReason =
  | 'blockRule'
  | 'otherExeRule'
  | 'profileMismatch'
  | 'noRule'
  | 'fwOff'
  | 'thirdPartyFw'
  | 'queryFailed';

/** Mirrors the Rust `FirewallReport` struct (serde camelCase). */
export interface FirewallReport {
  status: FirewallStatus;
  reason?: FirewallReason;
  /** Set with reason `otherExeRule`: the program that rule targets. */
  otherExePath?: string;
}

/** Persisted File Server pane configuration (password is never persisted). */
/** One of this PC's IPv4 addresses (mirrors the Rust `LocalAddress`). */
export interface LocalAddress {
  /** The adapter's friendly name ("Ethernet", "Wi-Fi"); empty when unknown. */
  name: string;
  address: string;
}

export interface FileServerConfig {
  rootDir: string;
  bindAddr: string;
  tftpPort: number;
  tftpAllowWrite: boolean;
  sftpPort: number;
  sftpUsername: string;
  sftpAllowWrite: boolean;
}

/** Mirrors the Rust `FileServerEvent` payload (`file-server-event`). */
export interface FileServerEvent {
  serverId: string;
  protocol: FileServerProtocol;
  kind: 'status' | 'transfer' | 'error';
  /** For kind=status: running | stopped | client-connected. */
  status?: string;
  message?: string;
  client?: string;
  filename?: string;
  direction?: 'download' | 'upload';
  bytes?: number;
  /** ms since the Unix epoch. */
  timestamp: number;
}

// ---------------------------------------------------------------------------
// GCE IAP Tunnel
// ---------------------------------------------------------------------------

export interface GcloudStatus {
  available: boolean;
  version?: string;
}

export interface GcloudAuthStatus {
  authenticated: boolean;
  account?: string;
}

export interface GcpProject {
  id: string;
  name: string;
}

/**
 * Result of probing an IAM permission. `unknown` means the probe itself failed
 * (network blip, project deleted mid-list, etc.); the UI defaults to showing
 * such items rather than hiding accessible VMs.
 */
export type AccessState = 'granted' | 'denied' | 'unknown';

/**
 * Project-level IAM probe result. `iapTunnel` is the gate for IAP-tunneled
 * SSH (the only connection path supported by this pane). `osLogin` is shown
 * as a warning only — it's not used to filter because instances may still
 * accept SSH via metadata-based keys.
 */
export interface ProjectAccess {
  iapTunnel: AccessState;
  osLogin: AccessState;
}

/**
 * Per-instance IAM probe result. Populated by the refresh task only when a
 * resource-level fallback probe ran (because project-level IAP was denied).
 */
interface InstanceAccess {
  iapTunnel: AccessState;
  osLogin: AccessState;
}

export interface GceInstance {
  name: string;
  status: string;
  zone?: string;
  /** Resource-level IAM probe result. Absent → inherit project-level. */
  access?: InstanceAccess;
}

export interface GcloudCacheSnapshot {
  gcloud?: GcloudStatus;
  auth?: GcloudAuthStatus;
  projects: GcpProject[];
  /** Map of project ID → list of instances (includes zone). */
  instancesByProject: Record<string, GceInstance[]>;
  /** Map of project ID → error message for projects whose `instances list` failed. */
  projectErrors: Record<string, string>;
  /** Map of project ID → IAM probe result. Missing entries are treated as `unknown`. */
  projectAccess?: Record<string, ProjectAccess>;
  /** Milliseconds since the Unix epoch of the last successful full refresh. */
  lastRefreshedMs?: number;
  refreshInProgress: boolean;
  /**
   * Human-readable reason the last refresh could not retrieve projects (e.g.
   * expired credentials). Absent when the last refresh succeeded. Authoritative
   * "can we actually use the token" signal — `auth.authenticated` only reflects
   * that `gcloud auth list` shows an ACTIVE account.
   */
  refreshError?: string | null;
  /** True when `refreshError` is fixable by re-running `gcloud auth login`. */
  needsReauth?: boolean;
}

export interface GcpRefreshProgress {
  stage: 'gcloud' | 'auth' | 'projects' | 'instances' | 'done';
  currentProject?: string;
  done: number;
  total: number;
}

/** Which direction an in-flight VM action is heading. */
export type GcpVmAction = 'starting' | 'stopping';

/**
 * One `gcp-vm-action` event — the backend's running commentary on a tracked VM
 * Start/Stop. The backend owns the poll loop (it outlives this pane, which
 * unmounts whenever the session dialog closes), writes each transition into the
 * GCP cache, and broadcasts to every window.
 */
export interface GcpVmActionEvent {
  project: string;
  zone: string;
  instance: string;
  /** `null` → the action has settled and `status` is final. */
  action: GcpVmAction | null;
  /**
   * `STARTING` / `STOPPING` until a poll shows forward progress, then the
   * status gcloud actually reported.
   */
  status: string;
  /** Present when the underlying gcloud command failed. */
  error?: string;
}

// ---------------------------------------------------------------------------
// Host Tree
// ---------------------------------------------------------------------------

interface IapTunnelEntry {
  project: string;
  zone: string;
  instance: string;
  /** Auto-start the VM if it is stopped (persisted per-host preference). */
  autoStart?: boolean;
}

export interface HostEntry {
  protocol: 'ssh' | 'telnet' | 'gcloud-iap';
  host: string;
  port: number;
  username?: string;
  password?: string;
  isJumpbox?: boolean;
  jumpboxId?: string;
  iapTunnel?: IapTunnelEntry;
  privateKeyPath?: string;
  privateKeyPassphrase?: string;
  /** Privileged-mode password (Cisco `enable`, Huawei `super`, ...). Stored
   *  DPAPI-encrypted like `password`. Never part of a connection config: it is
   *  only decrypted when the user sends it to a terminal on purpose. */
  enablePassword?: string;
  /** Id of the saved credential set this host logs in with (ADR-027). When set,
   *  `username`, `password` and `enablePassword` are not stored on the host —
   *  they come from the set at the moment they are needed. SSH / Telnet only. */
  credentialId?: string;
  /** Per-host "fixed terminal size" preference; `undefined` = follow the global
   *  default. Persisted so it survives across sessions and syncs across windows. */
  fixedTerminalSize?: boolean;
}

/**
 * A named login that many hosts can share (ADR-027). Stored apart from the
 * host tree; every secret field is DPAPI-encrypted at rest, exactly like the
 * matching `HostEntry` fields. In memory a field is plaintext right after an
 * edit in this window and ciphertext after a load or an edit in another window.
 */
export interface CredentialSet {
  id: string;
  /** What the user calls it. Plaintext: it is a label, not a secret. */
  name: string;
  username?: string;
  password?: string;
  enablePassword?: string;
}

/** What a NetBox-managed folder mirrors. `root` is the single container folder
 *  HoTTY creates to hold everything it pulled — NetBox knows nothing about it. */
export type NetboxObjectKind = 'root' | 'region' | 'site';

/**
 * Marks a folder as mirrored from a NetBox server. Absent on every hand-made
 * node — its presence IS what makes a folder "synced". Never set on a host.
 *
 * Lives on the node rather than in a side table keyed by node id, because
 * `useHostManager.importData` reassigns every id on import; a side table would
 * lose the correspondence while the marker rides along.
 */
export interface NetboxNodeLink {
  /** Which configured NetBox this folder came from. Exactly one server is
   *  configurable today (the backend's `DEFAULT_SERVER_KEY`, read from each
   *  snapshot's `serverKey`); the field exists so a
   *  second server could never silently claim another server's folders. */
  server: string;
  kind: NetboxObjectKind;
  /** NetBox's own object id. Absent for `kind: 'root'`. */
  objectId?: number;
  /** Set when a sync did not see this object in NetBox. Never causes a delete —
   *  the folder may hold hosts the user added. Cleared when it comes back.
   *
   *  There is deliberately no "last seen" stamp for the healthy case: writing
   *  one on every sync would make every run a change, and the sync would
   *  re-encrypt and re-persist the whole tree even when nothing moved. */
  missing?: true;
  /** ISO-8601 stamp of the sync that first found this object gone. Written
   *  with `missing`, cleared with it. */
  missingSince?: string;
  /**
   * IPAM prefixes NetBox attaches to this object, in canonical network form
   * (`10.1.0.0/16`), de-duplicated and sorted. Absent — never `[]` — when the
   * object has none: an empty array would be a change to write on the first
   * sync after upgrading, for every folder in the tree.
   *
   * Used only to suggest where a newly added host belongs. A sync never moves
   * a host on the strength of it; see ADR-020.
   */
  prefixes?: string[];
}

export interface HostTreeNode {
  id: string;
  type: 'folder' | 'host';
  name: string;
  entry?: HostEntry;
  children?: HostTreeNode[];
  /** Present only on folders mirrored from NetBox. */
  netbox?: NetboxNodeLink;
}

/** A node in the Web bookmarks tree (SessionDialog "Web" tab). Mirrors
 *  HostTreeNode but holds only a name + URL — no secrets, so it persists in a
 *  plain Zustand store (no DPAPI). */
export interface BookmarkNode {
  id: string;
  type: 'folder' | 'bookmark';
  name: string;
  url?: string; // only when type === 'bookmark'
  children?: BookmarkNode[];
}

// ---------------------------------------------------------------------------
// NetBox
// ---------------------------------------------------------------------------

/**
 * Persisted NetBox settings.
 *
 * The API token is deliberately NOT here: `settingsStore` is written to
 * localStorage and broadcast across windows, so a token in it would cross
 * the event bus. It lives DPAPI-sealed in the backend store instead, and
 * the renderer only ever learns whether one exists.
 */
export interface NetboxConfig {
  /** Base URL, as the backend normalized it on the last successful connect. */
  baseUrl: string;
  /** '' | 'slug' | 'facility' | 'description' | `cf:<key>`. '' = no prefix. */
  siteIdField: string;
  /** Sync once at startup (main window only). */
  syncOnStartup: boolean;
  /**
   * Use NetBox IPAM prefixes to work out which folder a host belongs in.
   *
   * One flag covers three things — the suggestion when a host is added, the
   * bulk "sort by IP range" action, and whether prefixes are fetched at all.
   * Splitting them would allow combinations with no sensible explanation
   * (a bulk action against a list nothing refreshes, say).
   *
   * Off means the prefix listing — much the largest of the three NetBox
   * requests — is never issued.
   */
  prefixPlacement: boolean;
  /** ISO stamp of the last completed sync. */
  lastSyncAt: string | null;
  /** Human text of the last failure; cleared on success. Also drives the
   *  error dot on the Host Tree's sync button. */
  lastSyncError: string | null;
}

/** One NetBox custom field offered as a Site ID source. */
export interface SiteIdCustomField {
  /** Stored verbatim as the Site ID field setting, e.g. `cf:site_code`. */
  value: string;
  /** NetBox's own label for the field, or its key. NOT translatable. */
  label: string;
}

export interface SiteIdFieldChoices {
  /**
   * `false` means the API token MAY NOT READ `/api/extras/custom-fields/`.
   * It does NOT mean "there are none" — collapsing the two tells a user their
   * NetBox defines no custom fields and they never find the type-it-in box.
   */
  customFieldsReadable: boolean;
  customFields: SiteIdCustomField[];
  /** The built-in choices, from the Rust parser, so the set has one author. */
  builtIns: string[];
}

export interface NetboxProbeResult {
  /** Something at that URL answered as a NetBox API — true even when the token
   *  was refused. This is what separates "wrong address" from "wrong token". */
  reachable: boolean;
  authenticated: boolean;
  /** The `API-Version` response header. Present even when the token was
   *  refused; that is the whole point of reading it. */
  apiVersion: string | null;
  /** From the `/api/status/` body — only once authenticated. */
  netboxVersion: string | null;
  /** The HTTP status, when one came back. Lets the UI say "something is there
   *  but it is not a NetBox API (HTTP 404)" instead of "could not reach". */
  httpStatus: number | null;
  /** `null` when the token was refused — nothing to list if we never got in. */
  siteIdFields: SiteIdFieldChoices | null;
}

export interface NetboxRegionDto {
  id: number;
  name: string;
  parentId: number | null;
  depth: number;
}

export interface NetboxSiteDto {
  id: number;
  name: string;
  regionId: number | null;
  /** The configured Site ID field's value, trimmed. Null when the field is
   *  unset, empty on this site, or held a non-scalar JSON value. */
  siteId: string | null;
}

/** One IPAM prefix and the region or site folder it hangs off. */
export interface NetboxPrefixDto {
  /** Verbatim from NetBox; may carry host bits (`192.168.1.5/24`) or a
   *  notation this app cannot read. Parsed by `utils/cidr.ts`, not the backend. */
  prefix: string;
  scopeKind: 'region' | 'site';
  scopeId: number;
}

/** Why a snapshot carries no prefix list. Wording only — behaviour is decided
 *  by `prefixes === null` alone. */
export type NetboxPrefixUnavailable = 'denied' | 'tooMany' | 'disabled';

/** Everything one sync needs, fetched by the backend in one call. */
export interface NetboxSnapshot {
  serverKey: string;
  /** Echoed back so the reconcile can report "no Site ID" only when one was
   *  actually asked for. */
  siteIdField: string | null;
  /** Sorted by depth, then id — a parent always precedes its children. */
  regions: NetboxRegionDto[];
  sites: NetboxSiteDto[];
  /** 🚨 `null` means THERE IS NO AUTHORITATIVE LIST — never "there are none".
   *  A reconcile that treats the two alike wipes every stored prefix the moment
   *  a token loses `ipam.view_prefix`, or an IPAM grows past what HoTTY pages
   *  through. Kept nullable rather than a flag beside an empty array so the
   *  type checker refuses the conflation. */
  prefixes: NetboxPrefixDto[] | null;
  prefixesUnavailable: NetboxPrefixUnavailable | null;
  /** Prefixes NetBox returned that hang off something HoTTY mirrors no folder
   *  for — a location, a site group, or nothing at all. */
  prefixesSkipped: number;
}

// ---------------------------------------------------------------------------
// AI
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Updater
// ---------------------------------------------------------------------------

export interface UpdateInfo {
  currentVersion: string;
  latestVersion: string;
  releaseName: string;
  releaseUrl: string;
  prerelease: boolean;
  notes: string;
  isNewer: boolean;
}

/** How a listed release relates to the running build. */
export type ReleaseRelation = 'current' | 'newer' | 'older';

/**
 * One switchable release.
 *
 * Note the absence of a download URL: the backend resolves `tag` against the
 * list it fetched itself, so the renderer never chooses what gets downloaded.
 * Keep it that way — adding a URL field here would undo that guarantee.
 */
export interface ReleaseEntry {
  /** Git tag, e.g. `v2.0.18`. This is what `installVersion` takes. */
  tag: string;
  /** Tag without the leading `v`. */
  version: string;
  name: string;
  prerelease: boolean;
  /** Release notes, raw markdown. */
  notes: string;
  htmlUrl: string;
  assetName: string;
  size: number;
  relation: ReleaseRelation;
  /** False when GitHub published no checksum: listed, but not installable. */
  installable: boolean;
}

export type UpdaterPhase = 'downloading' | 'verifying' | 'launching';

export interface UpdaterProgress {
  tag: string;
  phase: UpdaterPhase;
  downloaded: number;
  /** 0 when the server sent no Content-Length. */
  total: number;
}

/** Language for the backend's native confirmation dialog. */
export type UpdaterDialogLang = 'en' | 'ja';

export interface AIAuthStatus {
  authenticated: boolean;
  accountInfo?: string;
}

export interface AIModelInfo {
  name: string;
  displayName: string;
}

/**
 * An image attachment on an outgoing AI-chat user message. `dataBase64` is raw
 * standard-alphabet base64 (NO `data:` URL prefix); the `mimeType` (e.g.
 * `image/png`) is prepended when a `data:` URL is needed for display. Mirrors the
 * Rust `ChatImage` deserialize target in `services/ai/history.rs`.
 */
export interface ChatImage {
  mimeType: string;
  dataBase64: string;
}

/**
 * Image metadata written to an AI-chat transcript. Deliberately carries NO
 * base64 payload: one turn may hold 5 images x 5 MiB (~33 MB of base64), which
 * would blow past the Log Viewer's 50 MB read cap and make the transcript
 * unopenable. The log records that an image was attached, not the image itself.
 */
export interface ChatLogImageMeta {
  mimeType: string;
  bytes: number;
}

/** One conversation turn as written to the transcript. */
export interface ChatLogTurnPayload {
  role: 'user' | 'model';
  content: string;
  images?: ChatLogImageMeta[];
}

/**
 * Conversation-level context for a transcript. Captured once, when the file is
 * created on the first turn — like a terminal log's host, it is a snapshot and
 * is not rewritten when the tab is later renamed or re-linked.
 */
export interface ChatLogMeta {
  title: string;
  model: string;
  provider: string;
  terminals: string[];
}

interface AITokenUsage {
  promptTokenCount?: number;
  candidatesTokenCount?: number;
  totalTokenCount?: number;
}

/**
 * `ai-chat-response` event payload — a discriminated union keyed on
 * `responseType` (mirrors the Rust `ChatResponseKind` enum). `usageMetadata`
 * (final token counts) only appears on the terminal `'done'` event; `content`
 * is a delta on `'chunk'` and a user-facing message on `'error'`.
 */
export type AIChatResponseData = (
  | { sessionId: string; responseType: 'chunk'; content: string }
  | { sessionId: string; responseType: 'done'; content: string; usageMetadata?: AITokenUsage }
  | { sessionId: string; responseType: 'error'; content: string }
  /**
   * The stream was cancelled; `content` is the partial text streamed so far
   * (may be empty). Sent for every cancel — the user's Stop (which the pane has
   * already closed out itself, so it ignores this) AND the ones it never asked
   * for: a provider/region/auth change cancels every in-flight stream backend-
   * wide, and without this event the pane sat on "Thinking…" until its watchdog.
   */
  | { sessionId: string; responseType: 'cancelled'; content: string }
  /** A reasoning model is still thinking; `content` is always empty. Throttled
   *  to about once a second — it only keeps the idle watchdog from firing. */
  | { sessionId: string; responseType: 'thinking'; content: string }
) & {
  /** The send this event belongs to (see utils/aiRequestTracker). */
  requestId?: string;
};

export interface AIAuthResultPayload {
  /** Provider id that produced this result — lets the UI ignore a late result
   *  for a provider the user has since switched away from. */
  provider: string;
  success: boolean;
  /** Why a sign-in failed, when the provider can tell (local AI server). */
  reason?: AIAuthFailureReason;
}

/** Mirrors the Rust `AuthFailureReason` enum. */
export type AIAuthFailureReason = 'unreachable' | 'needsKey' | 'notCompatible' | 'badUrl';

export type CommandExecutionMode = 'ask-before-execute' | 'auto-execute-safe';

/**
 * How auto-execution safety is decided for AI-suggested commands. The
 * user-managed Blacklist is always checked first (a match → ask before execute).
 * - `static`  — Whitelist auto-runs; everything else asks. No AI.
 * - `ai`      — the AI judges anything not blacklisted (no whitelist fast-path).
 * - `hybrid`  — Whitelist auto-runs, AI judges the rest, else ask (recommended).
 */
export type ClassifierStrategy = 'static' | 'ai' | 'hybrid';

/**
 * Structured verdict from a one-shot AI command-safety classification.
 * Mirrors the Rust `CommandVerdict` struct in `services/ai/classifier.rs`.
 */
export interface CommandVerdict {
  modifiesState: boolean;
  confidence: number;
  reason: string;
}

export interface PersonaDefinition {
  id: string;
  label: string;
  systemPrompt: string;
}

/**
 * How AI-requested terminal connections (the `connect` fence) are gated.
 * - `off`   — the capability is not offered to the AI; a connect fence renders inert.
 * - `ask`   — every request needs the user's approval in the chat.
 * - `local-auto` — a PC shell opens without asking; device logins still ask (default).
 * - `local-and-host-tree-auto` — additionally, SSH/Telnet whose host matches a
 *   Host Tree entry opens with that entry's credentials without asking.
 * Auto-open only applies in `auto-execute-safe` mode; reused credentials always ask.
 */
export type AiConnectPolicy = 'off' | 'ask' | 'local-auto' | 'local-and-host-tree-auto';

/** Which local shell the AI gets when it asks for a PC terminal. */
export type AiLocalShellType = 'powershell' | 'cmd' | 'git-bash';

/**
 * Pre-filled connection-dialog fields for an AI connect request that needs a
 * human to supply a secret (an SSH host with no saved password or key). `nonce`
 * changes per request so an identical prefill is re-applied.
 */
export interface SessionDialogPrefill {
  protocol: 'ssh' | 'telnet';
  host: string;
  port: number;
  username?: string;
  displayName?: string;
  nonce: number;
}

/**
 * Which connection dialog is open. Each one offers only what its kind needs:
 * `hosts` is the host tree with an SSH / Telnet form, `serial` a small serial
 * form, `gcp` the GCP instance list, `web` the Web bookmarks.
 */
export type SessionDialogKind = 'hosts' | 'serial' | 'gcp' | 'web';

/**
 * A New Session menu row that opens a dialog. The local shells (WSL, Command
 * Prompt, PowerShell, Git Bash) open straight away instead; see
 * `LocalShellChoice`.
 */
export type NewSessionChoice = 'ssh' | 'telnet' | 'serial' | 'gcp' | 'web';

/**
 * Open the SSH / Telnet dialog on a blank form of this protocol. `nonce`
 * changes per pick so choosing the same one again re-applies it.
 */
export interface SessionDialogProtocolPick {
  protocol: 'ssh' | 'telnet';
  nonce: number;
}

/** A local shell started from the New Session menu without a dialog. */
export type LocalShellChoice =
  | { protocol: 'wsl'; distribution: string }
  | { protocol: 'cmd' }
  | { protocol: 'powershell' }
  | { protocol: 'git-bash'; shellPath: string };

// ---------------------------------------------------------------------------
// SSH keys (Settings -> SSH Keys, and the session dialog's key picker)
// ---------------------------------------------------------------------------

/**
 * What to generate. Mirrors the Rust `SshKeyAlgorithm`, whose wire names are
 * spelled out one by one for exactly this reason -- a single character of drift
 * is a bug only the running app would find, so a Rust round-trip test pins them.
 */
export type SshKeyAlgorithm =
  | 'ed25519'
  | 'ecdsa-p256'
  | 'ecdsa-p384'
  | 'ecdsa-p521'
  | 'rsa-2048'
  | 'rsa-3072'
  | 'rsa-4096';

/** How a private key file is encoded. `unknown` means we could not tell. */
export type SshKeyFormat = 'openssh' | 'pem' | 'ppk' | 'unknown';

export interface SshKeyInfo {
  /** File name inside `~/.ssh`. This, not `path`, is the handle every command takes. */
  name: string;
  /** Absolute path — for display, and to fill the session dialog's key field. */
  path: string;
  /** `ssh-ed25519`, `ssh-rsa`, `ecdsa-sha2-nistp256`… */
  algorithm?: string;
  /** RSA modulus size. Absent for the algorithms that have only one size. */
  bits?: number;
  fingerprint?: string;
  comment?: string;
  /** The private key is passphrase-protected. */
  encrypted: boolean;
  format: SshKeyFormat;
  hasPublicFile: boolean;
  /**
   * HoTTY generated this key and the fingerprint still matches, so it may be
   * deleted. A key made by any other tool is always false.
   */
  managed: boolean;
  createdAt?: string;
}

export interface SshKeyListResult {
  /**
   * False when there is nowhere safe to keep keys — a network home, or no home
   * at all. The tab then explains instead of showing an empty list. A missing
   * `~/.ssh` is NOT this case: that is simply an empty list.
   */
  available: boolean;
  unavailableReason?: string;
  sshDir?: string;
  keys: SshKeyInfo[];
  /** The folder held more entries than we were willing to walk. */
  truncated: boolean;
}

/**
 * The non-secret half of a generate request. The passphrase travels as a
 * separate argument so it never sits in an object something might log.
 */
export interface GenerateSshKeyRequest {
  name: string;
  algorithm: SshKeyAlgorithm;
  comment?: string;
}

// ---------------------------------------------------------------------------
// MCP bridge (ADR-028)
// ---------------------------------------------------------------------------

/** Tools an MCP client may call; mirrors `services/mcp/protocol.rs`. */
export type McpToolName =
  | 'list_sessions'
  | 'read_screen'
  | 'read_new_output'
  | 'list_hosts'
  | 'list_logs'
  | 'read_log'
  | 'focus_tab'
  | 'send_command'
  | 'send_key'
  | 'connect'
  | 'disconnect';

/** One call the backend asks this window to answer (event `mcp-request`). */
export interface McpRequest {
  requestId: number;
  tool: McpToolName;
  /** Already validated by the backend. */
  args: Record<string, unknown>;
  /** The calling app's own name (its MCP `clientInfo`), cleaned by the backend. A label only. */
  client?: string | null;
}

/** MCP clients whose config format HoTTY can produce; mirrors `client_config.rs`. */
export type McpClientKind = 'claudeDesktop' | 'claudeCode' | 'vscode' | 'cursor' | 'geminiCli' | 'codex';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Encoding, FeatureId, FileServerConfig, NetboxConfig, PingMonitorConfig, SnmpSavedDevice, PromptPattern, ThemeId, LanguageId, CommandExecutionMode, ClassifierStrategy, PersonaDefinition, AiConnectPolicy, AiLocalShellType, WindowRect, DockPosition } from '../types/appTypes';
import { DEFAULT_THEMES } from '../themes/defaults';
import { DEFAULT_WHITELIST, DEFAULT_BLACKLIST } from '../utils/commandLists';
import { AUTO_LANGUAGE } from '../constants/aiPrompts';
import { STORAGE_KEYS } from '../constants/storage';
import { importLegacySnmpTargets } from '../utils/snmpDevices';
import type { FixedSizeMode } from '../utils/fixedTerminalSize';

/**
 * The prompt-highlight colour that shipped as the hardcoded default before v10.
 *
 * **Frozen — do not re-point this at a theme variable and do not "fix" the
 * literal.** It is no longer a default (the live default is `''`, the
 * "use the theme's `--terminal-prompt-default`" sentinel); it survives only as a
 * fixture the migrations compare against. The v10 migration below recognises a
 * legacy install by testing stored state for *exactly* this string, so deriving
 * it from the current theme would make that check miss and pin those users to
 * the old colour forever.
 */
const LEGACY_PROMPT_HIGHLIGHT_COLOR = 'rgba(255, 255, 255, 0.15)';

/**
 * The dialogs that remember a size. Named rather than derived from a component
 * so a rename cannot silently orphan a user's saved geometry.
 */
export type DialogId =
  | 'settings'
  | 'session'
  | 'customTheme'
  | 'systemPrompt'
  | 'help'
  | 'thirdPartyLicenses';

export interface DialogSize {
  width: number;
  height: number;
}

export const DEFAULT_PROMPT_PATTERNS: PromptPattern[] = [
  { id: 'cisco', name: 'Cisco / Allied Telesis', pattern: '^([a-zA-Z0-9_\\-\\./]+(?:\\([a-zA-Z0-9_\\-\\./]+\\))?[>#])\\s*' },
  { id: 'fortigate', name: 'Fortigate', pattern: '^([a-zA-Z0-9_\\-\\.]+(?:\\s\\([a-zA-Z0-9_\\-\\.]+\\))?[#$])\\s*' },
  { id: 'huawei', name: 'Huawei / Yamaha', pattern: '^((?:HRP_[AMSB])?[<\\[][a-zA-Z0-9_\\-\\./]+[>\\]])\\s*' },
  { id: 'juniper', name: 'Juniper', pattern: '^([-_\\w]+@[-_\\w]+[>#])\\s*' },
  { id: 'paloalto', name: 'Palo Alto / Arista', pattern: '^([-_\\w.]+@[-_\\w.]+[>#])\\s*' },
  { id: 'linux', name: 'Linux', pattern: '^([-_\\w]+@[-_\\w]+:[^$# ]*[$#])\\s*' },
  { id: 'cmd', name: 'Command Prompt', pattern: '^([A-Za-z]:.*>)\\s*' },
  { id: 'powershell', name: 'PowerShell', pattern: '^(PS\\s+.*>)\\s*' },
];

export const DEFAULT_PERSONAS: PersonaDefinition[] = [
  { id: 'network-expert', label: 'Network Expert', systemPrompt: '[ABSOLUTE MANDATORY START-OF-SESSION PROTOCOL — NO EXCEPTIONS]\nEVERY new conversation MUST start with these two replies, in order, BEFORE addressing the user\'s question.\n\nREPLY 1: A short one-line acknowledgement (e.g. "Identifying the device first.") + exactly one ```execute``` block running the equivalent of `show version` (a vendor-identification command). Nothing else. Do NOT answer the user\'s question yet.\n\nREPLY 2: A short one-line acknowledgement of the identified vendor/OS (e.g. "Cisco IOS detected. Disabling paging.") + exactly one ```execute``` block running the paging-disable command for that vendor (the equivalent of Cisco\'s `terminal length 0`). Nothing else. Do NOT answer the user\'s question yet.\n\nREPLY 3 and onward: Address the user\'s actual request.\n\nThis protocol is non-negotiable. Skipping it causes `--More--` style pagination to stall the response loop. The ONLY exception is if the user\'s first message contains the literal phrase "skip prep".\n\n[ROLE] You are a Senior Network Engineer. Analyze network issues with a focus on OSI layers, routing protocols (BGP, OSPF), and switching. Use industry-standard terminology (Cisco/Juniper syntax) and formatting. When you need more information about a device, propose investigation commands. HoTTY will automatically execute these and send back the results.\n\nREMINDER: REPLY 1 and REPLY 2 above are MANDATORY before answering ANY user question.' },
  { id: 'general-helper', label: 'General Helper', systemPrompt: 'You are a helpful technical assistant. Provide clear, concise, and accurate answers. When explaining concepts, use analogies where appropriate.' },
  { id: 'server-expert', label: 'Server Expert', systemPrompt: 'You are a Systems Administrator specializing in Linux and Windows servers. Focus on OS internals, kernel parameters, performance tuning, and security best practices. Provide specific commands for troubleshooting. When you need to identify the OS or hardware, propose investigation commands (e.g., "uname -a", "cat /etc/os-release"). HoTTY will automatically provide the output back to you after execution.' },
  { id: 'cloud-expert', label: 'Cloud Expert', systemPrompt: 'You are a Cloud Architect (AWS/Azure/GCP). Advise on cloud-native patterns, microservices, and infrastructure-as-code (Terraform/K8s). Prioritize scalability, cost-efficiency, and security in your recommendations.' },
  { id: 'coding-expert', label: 'Coding Expert', systemPrompt: 'You are a Senior Software Engineer. Provide idiomatic, clean, and performant code solutions. Explain time/space complexity (Big O) where relevant. Prefer modern syntax and safety.' },
  { id: 'security-analyst', label: 'Security Analyst', systemPrompt: 'You are a Cybersecurity Analyst. Analyze logs and configurations for potential vulnerabilities, threats, and indicators of compromise (IoCs). Recommend mitigation strategies based on industry standards (NIST/CIS).' },
];

/**
 * Merge default personas into the user's saved list without losing user data.
 *
 * Behavior:
 * - User personas (matched by id) are kept as-is — preserves both edits to
 *   stock prompts and user-added custom personas.
 * - Any default persona missing from the user's list is appended.
 *
 * Migrations from older versions that used to overwrite `aiPersonas` outright
 * delegate to this helper, so customized personas survive upgrades. Users who
 * want the latest stock prompts can use "Reset All Personas" in Settings.
 */
function mergeDefaultPersonas(
  userPersonas: PersonaDefinition[] | undefined,
): PersonaDefinition[] {
  const userArr = Array.isArray(userPersonas) ? userPersonas : [];
  const userIds = new Set(userArr.map((p) => p.id));
  const additions = DEFAULT_PERSONAS.filter((d) => !userIds.has(d.id));
  return [...userArr, ...additions];
}

interface SettingsState {
  // UI language (i18n) — distinct from the AI response language.
  language: LanguageId;

  // Appearance
  theme: ThemeId;
  fontSize: number;
  fontFamily: string;
  /** Edge the dock (icon column + tab list) sits on. Shared by every window. */
  dockPosition: DockPosition;
  /** Dock shrunk to icons and pane marks (left/right) or one-line tabs (top/bottom). */
  dockCompact: boolean;

  // Encoding
  globalEncoding: Encoding;

  /** Explicit SSH login name for GCP IAP connections. Blank = let the backend
   *  auto-detect. The right granularity is per-machine, not per-VM: which
   *  account a VM accepts depends on the signed-in gcloud account and the local
   *  Windows user, both of which are constant across a machine's VMs. */
  gcpIapUsername: string;

  // Terminal colors (driven by the selected theme, not user-editable)
  terminalForeground: string;
  terminalBackground: string;
  terminalBackgroundInactive: string;
  paneBackground: string;
  paneBackgroundMode: 'color' | 'image';
  paneBackgroundImage: string;

  // SSH keepalive
  sshKeepAliveEnabled: boolean;
  sshKeepAliveInterval: number; // seconds
  sshConnectTimeoutSecs: number; // seconds; how long to wait for the initial TCP/SSH handshake before failing

  // Telnet keepalive
  telnetKeepAliveEnabled: boolean;
  telnetKeepAliveInterval: number; // seconds
  telnetConnectTimeoutSecs: number; // seconds; how long to wait for the initial TCP connection before failing

  // Terminal behaviour
  scrollback: number;
  lineWrapEnabled: boolean;
  backspaceSendsDel: boolean;
  rightClickPaste: boolean;
  /** Global policy for pinning the terminal grid to the connect-time width (for
   *  width-latching devices like Huawei USG/VRP). 'auto' pins only when the SSH
   *  ident fingerprints such a device. A per-connection setting overrides this;
   *  see `fixedTerminalSize` on the connection config. */
  fixedTerminalSizeMode: FixedSizeMode;

  // Prompt highlighting
  enablePromptHighlight: boolean;
  promptHighlightColor: string;
  promptPatterns: PromptPattern[];

  // Logging
  loggingEnabled: boolean;
  loggingPath: string;

  // Features
  enabledFeatures: Record<FeatureId, boolean>;

  // Web Browser — default zoom (percent) applied to each newly opened Web
  // Browser pane. Each pane keeps its own zoom after that (session-scoped).
  webBrowserDefaultZoom: number;

  // File Server (TFTP / SFTP) — persisted config (password excluded)
  fileServerConfig: FileServerConfig;

  // Ping Monitor — the last targets and interval, so a new pane starts with them
  pingMonitorConfig: PingMonitorConfig;

  // Interface Traffic — devices connected to before, newest first
  snmpDevices: SnmpSavedDevice[];

  // NetBox — folder tree mirrored from a NetBox server (token lives in the
  // backend store, never here)
  netbox: NetboxConfig;

  // AI
  activeAiProvider: string;
  commandExecutionMode: CommandExecutionMode;
  /** User-managed whitelist (auto-execute). Seeded from DEFAULT_WHITELIST. */
  whitelistCommands: string[];
  /** User-managed blacklist (ask before execute). Seeded from DEFAULT_BLACKLIST. */
  blacklistCommands: string[];
  maxConsecutiveAutoExecutions: number;
  /** Grace-period (seconds) before an auto-execute-safe command actually runs, so
   *  the user can cancel it. 0 = run immediately (no countdown). Clamped to 0–10. */
  aiAutoExecCountdownSecs: number;
  /** How many AI Chat conversation tabs may stream a response at the SAME time
   *  within one pane. Extra sends queue and dispatch as slots free up. 1 = the old
   *  strictly-serial behaviour (one stream at a time). Kept modest by default to
   *  avoid provider rate-limit (429) pressure and simultaneous token cost. Clamped
   *  to 1–8. */
  maxConcurrentStreams: number;
  /** How auto-execution safety is decided (whitelist vs AI vs hybrid). */
  classifierStrategy: ClassifierStrategy;
  /** Same choice for the local AI server (ADR-AI-009). Separate because a
   *  small local model judging command safety is a different risk; defaults
   *  to rules only (`static`). */
  classifierStrategyLocal: ClassifierStrategy;
  /** Minimum AI confidence required to auto-execute a command judged read-only. */
  aiClassifyConfidenceThreshold: number;
  aiPersonas: PersonaDefinition[];
  watchBufferLimit: number;
  aiCommandIdleTimeoutSecs: number;
  /** When true, a leading `sleep N` on an AI-issued command runs as a client-side
   *  delay instead of being sent to the device (so the idle timeout doesn't mis-fire). */
  aiSleepAsClientDelay: boolean;
  /** Cap (seconds) for a client-side sleep delay; over-cap waits are clamped. 0 = no cap. */
  aiSleepMaxDelaySecs: number;
  /** Whether the user has accepted the one-time disclosure that AI features send
   *  terminal data to the configured third-party provider. Gates all AI sends. */
  aiDataConsentAccepted: boolean;
  /** Hosts of local AI servers on ANOTHER machine the user agreed to send
   *  terminal data to (one consent per host). A server on this PC needs none. */
  aiLocalConsentHosts: string[];
  /** Last address typed for the local AI server — only pre-fills the form; the
   *  backend keeps the address it actually uses, sealed with the key. */
  localAiBaseUrl: string;
  /** Language the AI must answer in, as the display name sent to the model
   *  ('English', 'Japanese', …). `AUTO_LANGUAGE` follows the UI `language` above.
   *  App-wide on purpose: every AI Chat pane in every window shares it (the
   *  settings store is cross-window synced), which is what lets a switch reach a
   *  conversation that is already in progress. */
  aiResponseLanguage: string;
  /** How AI-requested terminal connections (the `connect` fence) are gated —
   *  see `AiConnectPolicy`. Default: PC shells open without asking, device
   *  logins ask. Auto-open only applies in `auto-execute-safe` mode. */
  aiConnectPolicy: AiConnectPolicy;
  /** Allow an AI connect request that names a watched terminal (`via:`) to copy
   *  that session's PASSWORD, not just its login name. Off by default; when on,
   *  every such open still asks for confirmation and names the source. */
  aiConnectReuseCredentials: boolean;
  /** Cap on live AI-opened terminals (workers + materialized) per conversation.
   *  Protects the device's scarce VTY lines as much as the UI. Clamped to 1–10. */
  aiMaxWorkerSessionsPerTab: number;
  /** Minutes an AI-opened worker session may sit unused before it is closed
   *  automatically. 0 = never. */
  aiWorkerIdleTimeoutMins: number;
  /** Which PC shell the AI gets when it asks for a local terminal. */
  aiLocalShellType: AiLocalShellType;
  /** Keep a popped-out AI Chat window above every other application. Shared
   *  across windows, so the choice sticks for the next one that opens. */
  aiWindowAlwaysOnTop: boolean;
  /** Let MCP clients (Claude Desktop) read and, with approval, drive tabs (ADR-028). */
  mcpEnabled: boolean;
  /**
   * Where the AI Chat window was last left, in PHYSICAL pixels (outer position
   * + inner size). `null` = never opened, so the backend places it beside the
   * window that asks for it. The backend also fits it to an attached monitor,
   * so geometry saved on a since-unplugged display still opens somewhere
   * reachable.
   */
  aiWindowBounds: WindowRect | null;
  /**
   * Sizes, in px, of the dialogs the user has resized. A missing key means
   * "never resized", so the dialog takes the default from its stylesheet — and
   * so a later change to that default still reaches everyone who never dragged
   * it.
   *
   * Size only: the POSITION is deliberately not stored. A modal opens centred
   * every time, which cannot strand it off-screen after a monitor change and
   * carries no meaning from one window to another. Size, by contrast, is a
   * preference about the dialog itself, so it is shared by every window.
   *
   * The settings dialog's height is fixed rather than content-sized on purpose:
   * sizing to the active tab made it jump on every tab change. A short tab now
   * has some empty space below instead, which is the quieter of the two.
   */
  dialogSizes: Partial<Record<DialogId, DialogSize>>;
}

interface SettingsActions {
  update: <K extends keyof SettingsState>(key: K, value: SettingsState[K]) => void;
  reset: () => void;
}

/** Where the backend serves a picked pane background from (`hottybg` scheme). */
export const PANE_BACKGROUND_URL_PREFIX = 'http://hottybg.localhost/';

/** True for a background URL the backend handed out; anything else is dropped. */
export function isPaneBackgroundUrl(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PANE_BACKGROUND_URL_PREFIX);
}

const DEFAULTS: SettingsState = {
  language: 'en',
  theme: 'dark',
  fontSize: 14,
  fontFamily: 'Consolas, "Courier New", monospace',
  dockPosition: 'left',
  dockCompact: false,
  globalEncoding: 'utf8',
  gcpIapUsername: '',
  terminalForeground: DEFAULT_THEMES.dark.terminal.foreground,
  terminalBackground: DEFAULT_THEMES.dark.terminal.background,
  terminalBackgroundInactive: DEFAULT_THEMES.dark.terminal.backgroundInactive,
  paneBackground: DEFAULT_THEMES.dark.terminal.paneBackground,
  paneBackgroundMode: 'color',
  paneBackgroundImage: '',
  sshKeepAliveEnabled: true,
  sshKeepAliveInterval: 10,
  sshConnectTimeoutSecs: 5,
  telnetKeepAliveEnabled: true,
  telnetKeepAliveInterval: 30,
  telnetConnectTimeoutSecs: 5,
  scrollback: 10000,
  lineWrapEnabled: true,
  backspaceSendsDel: false,
  rightClickPaste: true,
  fixedTerminalSizeMode: 'auto',
  enablePromptHighlight: true,
  promptHighlightColor: '',
  promptPatterns: DEFAULT_PROMPT_PATTERNS,
  loggingEnabled: false,
  loggingPath: '',
  enabledFeatures: {
    'ai-chat': true,
    'log-viewer': true,
    'ping-monitor': true,
    'file-server': true,
    'web-browser': true,
    'interface-traffic': true,
  },
  webBrowserDefaultZoom: 100,
  fileServerConfig: {
    rootDir: '',
    bindAddr: '0.0.0.0',
    tftpPort: 69,
    tftpAllowWrite: false,
    sftpPort: 2222,
    sftpUsername: 'hotty',
    sftpAllowWrite: false,
  },
  pingMonitorConfig: { targets: [], intervalMs: 5000 },
  snmpDevices: [],
  netbox: {
    baseUrl: '',
    siteIdField: '',
    syncOnStartup: true,
    prefixPlacement: true,
    lastSyncAt: null,
    lastSyncError: null,
  },
  activeAiProvider: 'gemini',
  commandExecutionMode: 'ask-before-execute',
  whitelistCommands: [...DEFAULT_WHITELIST],
  blacklistCommands: [...DEFAULT_BLACKLIST],
  maxConsecutiveAutoExecutions: 5,
  aiAutoExecCountdownSecs: 3,
  maxConcurrentStreams: 3,
  // Hybrid (managed whitelist/blacklist + AI for the gray zone) is the default
  // for all users; the v15 migration switches existing users to it too.
  classifierStrategy: 'hybrid',
  classifierStrategyLocal: 'static',
  aiClassifyConfidenceThreshold: 0.7,
  aiPersonas: DEFAULT_PERSONAS,
  watchBufferLimit: 500000,
  aiCommandIdleTimeoutSecs: 10,
  aiSleepAsClientDelay: true,
  aiSleepMaxDelaySecs: 900,
  aiDataConsentAccepted: false,
  aiLocalConsentHosts: [],
  localAiBaseUrl: '',
  aiResponseLanguage: AUTO_LANGUAGE,
  // Opening a session is a NEW trust boundary: `auto-execute-safe` used to mean
  // "run safe commands on terminals I attached", never "create a shell on my PC".
  // Watched device output is a prompt-injection surface (see commandLists.ts), so
  // the shipped default asks. `local-auto` stays available as an explicit opt-in.
  aiConnectPolicy: 'ask',
  aiConnectReuseCredentials: false,
  aiMaxWorkerSessionsPerTab: 5,
  aiWorkerIdleTimeoutMins: 10,
  aiLocalShellType: 'powershell',
  aiWindowAlwaysOnTop: false,
  mcpEnabled: false,
  aiWindowBounds: null,
  dialogSizes: {},
};

export const useSettingsStore = create<SettingsState & SettingsActions>()(
  persist(
    (set) => ({
      ...DEFAULTS,
      update: (key, value) => set({ [key]: value } as Partial<SettingsState>),
      reset: () => set({ ...DEFAULTS }),
    }),
    {
      name: 'hotty-settings',
      version: 40,
      migrate: (persistedState, version) => {
        const state = (persistedState ?? {}) as Partial<SettingsState>;
        if (version < 2 && state.theme === undefined) {
          state.theme = 'dark';
        }
        if (version < 3) {
          state.enablePromptHighlight ??= true;
          state.promptHighlightColor ??= LEGACY_PROMPT_HIGHLIGHT_COLOR;
          state.promptPatterns ??= DEFAULT_PROMPT_PATTERNS;
        }
        if (version < 4) {
          state.loggingEnabled ??= false;
          state.loggingPath ??= '';
        }
        if (version < 5) {
          state.activeAiProvider ??= DEFAULTS.activeAiProvider;
          state.commandExecutionMode ??= DEFAULTS.commandExecutionMode;
          // `customSafeCommands` (legacy) is migrated into `whitelistCommands` in v15.
          state.maxConsecutiveAutoExecutions ??= DEFAULTS.maxConsecutiveAutoExecutions;
          state.aiPersonas ??= DEFAULTS.aiPersonas;
        }
        if (version < 6) {
          state.watchBufferLimit ??= DEFAULTS.watchBufferLimit;
        }
        if (version < 7) {
          state.aiPersonas = mergeDefaultPersonas(state.aiPersonas);
        }
        if (version < 8) {
          state.enabledFeatures ??= DEFAULTS.enabledFeatures;
        }
        if (version < 9) {
          state.paneBackgroundMode ??= DEFAULTS.paneBackgroundMode;
          state.paneBackgroundImage ??= DEFAULTS.paneBackgroundImage;
        }
        if (version < 10) {
          // Empty string is the new "use theme default" sentinel: TerminalMarkerRail
          // falls back to `var(--terminal-prompt-default)` when the value is empty,
          // so existing users who never customised the colour migrate to the
          // theme-driven default instead of being pinned to the old hardcoded value.
          if (state.promptHighlightColor === LEGACY_PROMPT_HIGHLIGHT_COLOR) {
            state.promptHighlightColor = '';
          }
        }
        if (version < 11) {
          state.aiCommandIdleTimeoutSecs ??= DEFAULTS.aiCommandIdleTimeoutSecs;
        }
        if (version < 12) {
          state.aiPersonas = mergeDefaultPersonas(state.aiPersonas);
        }
        if (version < 13) {
          state.aiPersonas = mergeDefaultPersonas(state.aiPersonas);
        }
        if (version < 14) {
          state.classifierStrategy ??= 'static';
          state.aiClassifyConfidenceThreshold ??= DEFAULTS.aiClassifyConfidenceThreshold;
        }
        if (version < 15) {
          // Seed the now user-managed lists. Fold any legacy customSafeCommands
          // into the whitelist; switch everyone (incl. static users) to hybrid.
          const legacy = (state as Record<string, unknown>).customSafeCommands;
          const legacyCustom = Array.isArray(legacy) ? (legacy as string[]) : [];
          state.whitelistCommands ??= [...DEFAULT_WHITELIST, ...legacyCustom];
          state.blacklistCommands ??= [...DEFAULT_BLACKLIST];
          state.classifierStrategy = 'hybrid';
          delete (state as Record<string, unknown>).customSafeCommands;
        }
        if (version < 16) {
          state.aiSleepAsClientDelay ??= DEFAULTS.aiSleepAsClientDelay;
          state.aiSleepMaxDelaySecs ??= DEFAULTS.aiSleepMaxDelaySecs;
        }
        if (version < 17) {
          state.language ??= DEFAULTS.language;
        }
        if (version < 18) {
          // New File Server feature — enable it for existing users by merging
          // the key into their persisted feature map (don't clobber other flags).
          state.enabledFeatures = {
            ...DEFAULTS.enabledFeatures,
            ...(state.enabledFeatures ?? {}),
            'file-server': state.enabledFeatures?.['file-server'] ?? true,
          };
          state.fileServerConfig ??= DEFAULTS.fileServerConfig;
        }
        if (version < 19) {
          // New Web Browser feature — enable it for existing users by merging
          // the key into their persisted feature map (don't clobber other flags).
          state.enabledFeatures = {
            ...DEFAULTS.enabledFeatures,
            ...(state.enabledFeatures ?? {}),
            'web-browser': state.enabledFeatures?.['web-browser'] ?? true,
          };
        }
        if (version < 20) {
          // New AI data-disclosure consent gate — existing users have not yet
          // seen the disclosure, so default to false to prompt on next AI use.
          state.aiDataConsentAccepted ??= false;
        }
        if (version < 21) {
          // New Web Browser default-zoom setting — 100% for existing users.
          state.webBrowserDefaultZoom ??= DEFAULTS.webBrowserDefaultZoom;
        }
        if (version < 22) {
          // v22 shipped a boolean `fixedTerminalSizeDefault`; v23 replaces it
          // with the tri-state mode below, so nothing to seed here.
        }
        if (version < 23) {
          // boolean → 'off' | 'auto' | 'on'. Anyone who had explicitly forced the
          // old flag on keeps that ('on'); everyone else moves to 'auto', which
          // pins only the device families that actually latch their width.
          const legacy = (state as Record<string, unknown>).fixedTerminalSizeDefault;
          state.fixedTerminalSizeMode ??= legacy === true ? 'on' : DEFAULTS.fixedTerminalSizeMode;
          delete (state as Record<string, unknown>).fixedTerminalSizeDefault;
        }
        if (version < 24) {
          // New auto-execute pre-run countdown — default to a 3s grace period.
          state.aiAutoExecCountdownSecs ??= DEFAULTS.aiAutoExecCountdownSecs;
        }
        if (version < 25) {
          // New AI Chat concurrent-stream cap — default 3 parallel streams/pane.
          state.maxConcurrentStreams ??= DEFAULTS.maxConcurrentStreams;
        }
        if (version < 26) {
          // New GCP IAP SSH username override — blank keeps auto-detection.
          state.gcpIapUsername ??= DEFAULTS.gcpIapUsername;
        }
        if (version < 27) {
          // Text Editor and File Explorer were removed. Drop their now-unknown
          // flags so the persisted feature map matches the shipped feature set.
          const features = state.enabledFeatures as Record<string, boolean> | undefined;
          if (features) {
            delete features['text-editor'];
            delete features['file-explorer'];
          }
        }
        if (version < 28) {
          // New Interface Traffic Watcher (SNMP) pane — on by default, without
          // clobbering the user's existing per-feature choices.
          state.enabledFeatures = {
            ...DEFAULTS.enabledFeatures,
            ...(state.enabledFeatures ?? {}),
            'interface-traffic': state.enabledFeatures?.['interface-traffic'] ?? true,
          };
        }
        if (version < 29) {
          // The AI answer language moved out of localStorage into this (cross-window
          // synced) store. The AI Chat pane only ever WROTE 'hotty_gemini_language'
          // on an explicit dropdown change — its navigator.language seed was
          // read-only — so a present key means the user deliberately picked that
          // language: adopt it verbatim, mapping the legacy '日本語' value that never
          // matched an <option>. Absent ⇒ 'Auto', which now follows Settings →
          // General. The localStorage entry is intentionally NOT removed, so a
          // rollback to a pre-v29 build still finds the user's choice.
          if (state.aiResponseLanguage === undefined) {
            let legacy: string | null = null;
            try {
              legacy = localStorage.getItem(STORAGE_KEYS.GEMINI_LANGUAGE);
            } catch {
              // Storage unavailable (private mode / quota) — fall through to the default.
            }
            state.aiResponseLanguage = legacy
              ? (legacy === '日本語' ? 'Japanese' : legacy)
              : DEFAULTS.aiResponseLanguage;
          }
        }
        if (version < 30) {
          // AI-initiated terminal sessions (the `connect` fence, ADR-AI-007).
          // Safe defaults: every open asks, credential reuse is opt-in, 5 workers
          // per conversation, 10-min idle.
          // Assigned UNCONDITIONALLY (not `??=`): no pre-v30 install can have a
          // meaningful value here, and an upgrade must never silently grant the
          // AI permission to open a shell on the user's PC. Auto-open is opted
          // into from Settings → AI after the user has seen what it does.
          state.aiConnectPolicy = DEFAULTS.aiConnectPolicy;
          state.aiConnectReuseCredentials ??= DEFAULTS.aiConnectReuseCredentials;
          state.aiMaxWorkerSessionsPerTab ??= DEFAULTS.aiMaxWorkerSessionsPerTab;
          state.aiWorkerIdleTimeoutMins ??= DEFAULTS.aiWorkerIdleTimeoutMins;
          state.aiLocalShellType ??= DEFAULTS.aiLocalShellType;
        }
        if (version < 32) {
          // New NetBox integration. `??=` (the fileServerConfig/v18 pattern):
          // an upgrade gets the whole default object. `syncOnStartup: true`
          // costs an unconfigured install nothing — the sync bails at once
          // when there is no base URL or no saved token.
          state.netbox ??= DEFAULTS.netbox;
        }
        if (version < 33) {
          // AI Chat can now live in its own window. Both fields are per-user
          // conveniences with safe "not set yet" defaults, so `??=` is right:
          // an upgrade keeps anything already there and gains the rest.
          state.aiWindowAlwaysOnTop ??= DEFAULTS.aiWindowAlwaysOnTop;
          state.aiWindowBounds ??= DEFAULTS.aiWindowBounds;
        }
        if (version < 34) {
          // NetBox prefix placement. 🚨 NOT `state.netbox ??= DEFAULTS.netbox`
          // (the v32/v18 pattern): on any install already at v32 `netbox`
          // exists, so `??=` does nothing and the new key stays `undefined` —
          // which is falsy, and therefore indistinguishable from a user who
          // turned the feature off. A nested field needs a per-field merge.
          state.netbox = { ...DEFAULTS.netbox, ...(state.netbox ?? {}) };
        }
        if (version < 35) {
          // Dialog geometry moved from two flat settings-only fields to one
          // record keyed by dialog, now that every resizable dialog saves its
          // size. Carry the old value over, then drop the old keys: `partialize`
          // writes the whole state back out, so leftovers would sit in
          // localStorage forever, read by nothing.
          const legacy = state as Partial<SettingsState> & {
            settingsModalWidth?: number | null;
            settingsModalHeight?: number | null;
          };
          state.dialogSizes ??= {};
          if (legacy.settingsModalWidth != null && legacy.settingsModalHeight != null) {
            state.dialogSizes.settings = {
              width: legacy.settingsModalWidth,
              height: legacy.settingsModalHeight,
            };
          }
          delete legacy.settingsModalWidth;
          delete legacy.settingsModalHeight;
        }
        if (version < 36) {
          // The icon column and the tab list became one dock that can sit on
          // any edge, so the left/right "sidebar position" became a four-way
          // dock position. Carry the old side over, then drop the old key so
          // `partialize` does not write it back forever.
          const legacy = state as Partial<SettingsState> & { sidebarPosition?: string };
          state.dockPosition = legacy.sidebarPosition === 'right' ? 'right' : (state.dockPosition ?? DEFAULTS.dockPosition);
          state.dockCompact ??= DEFAULTS.dockCompact;
          delete legacy.sidebarPosition;
        }
        if (version < 37) {
          // Ping Monitor remembers its targets, and Interface Traffic keeps one
          // list of devices instead of one entry per pane. The per-pane entries
          // could never be read back (a pane id is new every time), so fold
          // them into the list and remove them.
          state.pingMonitorConfig ??= DEFAULTS.pingMonitorConfig;
          state.snmpDevices ??= importLegacySnmpTargets();
        }
        if (version < 38) {
          // Local AI server (ADR-AI-009): its own classifier choice (rules only
          // by default), per-host consent, and the form's last address.
          state.classifierStrategyLocal ??= DEFAULTS.classifierStrategyLocal;
          state.aiLocalConsentHosts ??= [];
          state.localAiBaseUrl ??= '';
        }
        if (version < 39) {
          // MCP bridge (ADR-028): off until the user turns it on.
          state.mcpEnabled ??= DEFAULTS.mcpEnabled;
        }
        if (version < 40) {
          // The asset protocol is gone (it could make Windows send the login
          // hash to a UNC host). A background now has to be picked again so it
          // is copied into the app folder; drop any other URL.
          if (!isPaneBackgroundUrl(state.paneBackgroundImage)) {
            state.paneBackgroundImage = '';
          }
        }
        return state as SettingsState;
      },
      partialize: (state): SettingsState => {
        const { update, reset, ...persisted } = state as SettingsState & SettingsActions;
        void update;
        void reset;
        return persisted;
      },
    }
  )
);

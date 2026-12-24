import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Encoding, FeatureId, FileServerConfig, NetboxConfig, PingMonitorConfig, SnmpSavedDevice, ThemeId, LanguageId, DockPosition } from '../types/appTypes';
import { DEFAULT_THEMES } from '../themes/defaults';
import { DEFAULT_WHITELIST, DEFAULT_BLACKLIST } from '../utils/commandLists';
import { importLegacySnmpTargets, stripDeviceSecrets } from '../utils/snmpDevices';
import type { FixedSizeMode } from '../utils/fixedTerminalSize';
import { removeRetiredStorage } from '../utils/retiredStorage';

/**
 * The dialogs that remember a size. Named rather than derived from a component
 * so a rename cannot silently orphan a user's saved geometry.
 */
export type DialogId =
  | 'settings'
  | 'session'
  | 'customTheme'
  | 'help'
  | 'thirdPartyLicenses';

export interface DialogSize {
  width: number;
  height: number;
}

interface SettingsState {
  // UI language (i18n).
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

  // Logging
  loggingEnabled: boolean;
  loggingPath: string;

  // Features
  enabledFeatures: Record<FeatureId, boolean>;

  // File Server (TFTP / SFTP) — persisted config (password excluded)
  fileServerConfig: FileServerConfig;

  // Ping Monitor — the last targets and interval, so a new pane starts with them
  pingMonitorConfig: PingMonitorConfig;

  // Interface Traffic — devices connected to before, newest first
  snmpDevices: SnmpSavedDevice[];

  // NetBox — folder tree mirrored from a NetBox server (token lives in the
  // backend store, never here)
  netbox: NetboxConfig;

  /** User-managed command lists behind the safety verdict on the MCP approval
   *  dialog (`commandSafety.ts`). Seeded from the defaults in `commandLists.ts`. */
  whitelistCommands: string[];
  blacklistCommands: string[];
  /** Let MCP clients (Claude Desktop) read and, with approval, drive tabs (ADR-028). */
  mcpEnabled: boolean;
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

/** Settings of the features v2.2 removed (ADR-029), deleted by the v41 migration. */
export const RETIRED_SETTINGS: readonly string[] = [
  // Prompt detection
  'enablePromptHighlight',
  'promptHighlightColor',
  'promptPatterns',
  // Web Browser pane
  'webBrowserDefaultZoom',
  // Built-in AI
  'activeAiProvider',
  'commandExecutionMode',
  'maxConsecutiveAutoExecutions',
  'aiAutoExecCountdownSecs',
  'maxConcurrentStreams',
  'classifierStrategy',
  'classifierStrategyLocal',
  'aiClassifyConfidenceThreshold',
  'aiPersonas',
  'watchBufferLimit',
  'aiCommandIdleTimeoutSecs',
  'aiSleepAsClientDelay',
  'aiSleepMaxDelaySecs',
  'aiDataConsentAccepted',
  'aiLocalConsentHosts',
  'localAiBaseUrl',
  'aiResponseLanguage',
  'aiConnectPolicy',
  'aiConnectReuseCredentials',
  'aiMaxWorkerSessionsPerTab',
  'aiWorkerIdleTimeoutMins',
  'aiLocalShellType',
  'aiWindowAlwaysOnTop',
  'aiWindowBounds',
];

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
  loggingEnabled: false,
  loggingPath: '',
  enabledFeatures: {
    'log-viewer': true,
    'ping-monitor': true,
    'file-server': true,
    'interface-traffic': true,
    'whois': true,
  },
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
  whitelistCommands: [...DEFAULT_WHITELIST],
  blacklistCommands: [...DEFAULT_BLACKLIST],
  mcpEnabled: false,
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
      version: 43,
      migrate: (persistedState, version) => {
        const state = (persistedState ?? {}) as Partial<SettingsState>;
        // Older steps also seeded settings that v41 removes; they write through
        // this untyped view and v41 deletes whatever they left.
        const loose = state as Record<string, unknown>;
        if (version < 2 && state.theme === undefined) {
          state.theme = 'dark';
        }
        if (version < 4) {
          state.loggingEnabled ??= false;
          state.loggingPath ??= '';
        }
        if (version < 8) {
          state.enabledFeatures ??= DEFAULTS.enabledFeatures;
        }
        if (version < 9) {
          state.paneBackgroundMode ??= DEFAULTS.paneBackgroundMode;
          state.paneBackgroundImage ??= DEFAULTS.paneBackgroundImage;
        }
        if (version < 15) {
          // Seed the now user-managed lists. Fold any legacy customSafeCommands
          // into the whitelist.
          const legacy = loose.customSafeCommands;
          const legacyCustom = Array.isArray(legacy) ? (legacy as string[]) : [];
          state.whitelistCommands ??= [...DEFAULT_WHITELIST, ...legacyCustom];
          state.blacklistCommands ??= [...DEFAULT_BLACKLIST];
          delete loose.customSafeCommands;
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
        if (version < 32) {
          // New NetBox integration. `??=` (the fileServerConfig/v18 pattern):
          // an upgrade gets the whole default object. `syncOnStartup: true`
          // costs an unconfigured install nothing — the sync bails at once
          // when there is no base URL or no saved token.
          state.netbox ??= DEFAULTS.netbox;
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
        if (version < 41) {
          // v2.2 removed the built-in AI, the Web Browser pane and prompt
          // detection (ADR-029). Drop their settings so `partialize` does not
          // write them back forever, and the localStorage keys they kept
          // (provider choices, the Gemini OAuth client, Web bookmarks).
          for (const key of RETIRED_SETTINGS) delete loose[key];
          const features = state.enabledFeatures as Record<string, boolean> | undefined;
          if (features) {
            delete features['ai-chat'];
            delete features['web-browser'];
          }
          if (state.dialogSizes) delete (state.dialogSizes as Record<string, unknown>).systemPrompt;
          removeRetiredStorage();
        }
        if (version < 42) {
          // SNMP communities and v3 passwords are kept in the host tree now
          // (on a host, or in a credential set). The pane's "used before" list
          // keeps only how to reach a device, never how to log in.
          state.snmpDevices = stripDeviceSecrets(state.snmpDevices);
        }
        if (version < 43) {
          // New Whois Search pane: on by default, other choices untouched.
          state.enabledFeatures = {
            ...DEFAULTS.enabledFeatures,
            ...(state.enabledFeatures ?? {}),
          };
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

import { describe, it, expect, beforeEach, vi } from 'vitest';
import { STORAGE_KEYS } from '../constants/storage';
import { RETIRED_STORAGE_KEYS } from '../utils/retiredStorage';
import { RETIRED_SETTINGS } from './settingsStore';

/**
 * The persist `migrate` function is defined inline inside `create(persist(...))`,
 * so it can only be exercised through a real rehydration: seed localStorage with
 * a persisted payload at the OLD version, then re-import the module fresh
 * (`vi.resetModules()` drops the singleton store so `persist` runs again).
 */
async function rehydrateFrom(persisted: Record<string, unknown>, version: number) {
  localStorage.setItem('hotty-settings', JSON.stringify({ state: persisted, version }));
  vi.resetModules();
  const { useSettingsStore } = await import('./settingsStore');
  return useSettingsStore.getState();
}

describe('settingsStore v32 migration (NetBox)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('seeds the whole NetBox config for a pre-v32 install', async () => {
    const s = await rehydrateFrom({ language: 'en' }, 31);
    expect(s.netbox).toEqual({
      baseUrl: '',
      siteIdField: '',
      syncOnStartup: true,
      prefixPlacement: true,
      lastSyncAt: null,
      lastSyncError: null,
    });
  });

  it('leaves the fields of an existing NetBox config alone', async () => {
    const existing = {
      baseUrl: 'https://netbox.example.com',
      siteIdField: 'cf:site_code',
      syncOnStartup: false,
      lastSyncAt: '2026-01-01T00:00:00.000Z',
      lastSyncError: null,
    };
    const s = await rehydrateFrom({ language: 'en', netbox: existing }, 31);
    // v34 adds `prefixPlacement` on top; everything the user set survives.
    expect(s.netbox).toEqual({ ...existing, prefixPlacement: true });
  });

  it('does not disturb settings from earlier versions', async () => {
    // The migration ladder is cumulative: a v18 install runs 19..32 in order.
    const s = await rehydrateFrom({ language: 'ja', theme: 'dark' }, 18);
    expect(s.language).toBe('ja');
    expect(s.netbox.baseUrl).toBe('');
    expect(s.fileServerConfig).toBeDefined();
  });
});

describe('settingsStore v34 migration (NetBox prefix placement)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('adds the placement flag to an existing NetBox config without touching the rest', async () => {
    // The trap this pins: `state.netbox ??= DEFAULTS.netbox` does NOTHING here,
    // because `netbox` already exists — the new key would stay `undefined`,
    // which is falsy and so looks exactly like "the user turned it off".
    const existing = {
      baseUrl: 'https://netbox.example.com',
      siteIdField: 'facility',
      syncOnStartup: false,
      lastSyncAt: '2026-01-01T00:00:00.000Z',
      lastSyncError: 'boom',
    };
    const s = await rehydrateFrom({ language: 'en', netbox: existing }, 33);
    expect(s.netbox.prefixPlacement).toBe(true);
    expect(s.netbox.baseUrl).toBe('https://netbox.example.com');
    expect(s.netbox.siteIdField).toBe('facility');
    expect(s.netbox.syncOnStartup).toBe(false);
    expect(s.netbox.lastSyncError).toBe('boom');
  });

  it('seeds the whole NetBox config, placement included, for a pre-v32 install', async () => {
    const s = await rehydrateFrom({ language: 'en' }, 31);
    expect(s.netbox.prefixPlacement).toBe(true);
  });

  it('keeps a placement flag the user already turned off', async () => {
    const s = await rehydrateFrom(
      { language: 'en', netbox: { baseUrl: '', siteIdField: '', syncOnStartup: true, prefixPlacement: false, lastSyncAt: null, lastSyncError: null } },
      33,
    );
    expect(s.netbox.prefixPlacement).toBe(false);
  });

  it('does not disturb settings from earlier versions', async () => {
    const s = await rehydrateFrom({ language: 'ja', theme: 'dark' }, 18);
    expect(s.language).toBe('ja');
    expect(s.netbox.prefixPlacement).toBe(true);
    expect(s.fileServerConfig).toBeDefined();
  });
});

describe('settingsStore v36 migration (dock position)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps a right-hand sidebar on the right', async () => {
    const s = await rehydrateFrom({ language: 'en', sidebarPosition: 'right' }, 35);
    expect(s.dockPosition).toBe('right');
  });

  it('puts a left-hand or unset sidebar on the left', async () => {
    expect((await rehydrateFrom({ language: 'en', sidebarPosition: 'left' }, 35)).dockPosition).toBe('left');
    localStorage.clear();
    expect((await rehydrateFrom({ language: 'en' }, 35)).dockPosition).toBe('left');
  });

  it('starts with the full-size dock and drops the old key', async () => {
    const s = await rehydrateFrom({ language: 'en', sidebarPosition: 'right' }, 35);
    expect(s.dockCompact).toBe(false);
    expect((s as unknown as Record<string, unknown>).sidebarPosition).toBeUndefined();
  });
});

describe('settingsStore v37 migration (Ping targets, SNMP devices)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('starts Ping Monitor with no targets at 5s', async () => {
    const s = await rehydrateFrom({ language: 'en' }, 36);
    expect(s.pingMonitorConfig).toEqual({ targets: [], intervalMs: 5000 });
  });

  it('folds the old per-pane Interface Traffic entries into one device list and removes them', async () => {
    localStorage.setItem('hotty_snmp_target_if-a', JSON.stringify({ host: '192.0.2.10', port: 161, version: 'v2c', remember: false }));
    const s = await rehydrateFrom({ language: 'en' }, 36);
    expect(s.snmpDevices.map((d) => d.host)).toEqual(['192.0.2.10']);
    expect(localStorage.getItem('hotty_snmp_target_if-a')).toBeNull();
  });

  it('keeps a device list that already exists', async () => {
    const devices = [{ host: '192.0.2.20', port: 161, version: 'v2c', username: '', securityLevel: 'authPriv', authProtocol: 'sha256', privProtocol: 'aes128', contextName: '', intervalMs: 10000, remember: false }];
    const s = await rehydrateFrom({ language: 'en', snmpDevices: devices }, 36);
    // Kept as it was, less the `remember` switch v42 retired.
    const { remember, ...kept } = devices[0];
    void remember;
    expect(s.snmpDevices).toEqual([kept]);
  });
});

describe('settingsStore v39 migration (MCP bridge)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('leaves the MCP bridge off for existing users', async () => {
    const s = await rehydrateFrom({ language: 'en' }, 38);
    expect(s.mcpEnabled).toBe(false);
  });
});

describe('settingsStore v40 migration (pane background off the asset protocol)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('drops an old asset-protocol background so it is picked again', async () => {
    const s = await rehydrateFrom(
      { language: 'en', paneBackgroundMode: 'image', paneBackgroundImage: 'http://asset.localhost/C%3A%5Cpics%5Cbg.png' },
      39,
    );
    expect(s.paneBackgroundImage).toBe('');
    expect(s.paneBackgroundMode).toBe('image');
  });

  it('drops a UNC path hidden in an asset URL', async () => {
    const s = await rehydrateFrom(
      { language: 'en', paneBackgroundImage: 'http://asset.localhost/%5C%5Chost%5Cs%5Ca.png' },
      39,
    );
    expect(s.paneBackgroundImage).toBe('');
  });

  it('keeps a background the backend already copied', async () => {
    const url = 'http://hottybg.localhost/0123456789abcdef0123456789abcdef.png';
    const s = await rehydrateFrom({ language: 'en', paneBackgroundImage: url }, 39);
    expect(s.paneBackgroundImage).toBe(url);
  });
});

describe('settingsStore v41 migration (built-in AI, Web Browser and prompt detection removed)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  const netbox = {
    baseUrl: 'https://netbox.example.com',
    siteIdField: 'facility',
    syncOnStartup: false,
    prefixPlacement: true,
    lastSyncAt: '2026-11-01T00:00:00.000Z',
    lastSyncError: null,
  };

  /** A v40 payload as v2.1.x wrote it: every retired setting present, some with real shapes. */
  const v40State = () => ({
    ...Object.fromEntries(RETIRED_SETTINGS.map((key) => [key, `stale-${key}`])),
    enablePromptHighlight: true,
    promptHighlightColor: '',
    promptPatterns: [{ id: 'cisco', name: 'Cisco', pattern: '^[A-Za-z0-9_-]+[>#] ?$' }],
    webBrowserDefaultZoom: 1.25,
    activeAiProvider: 'gemini',
    aiPersonas: [{ id: 'general', label: 'General', systemPrompt: 'You are helpful.' }],
    aiDataConsentAccepted: true,
    aiLocalConsentHosts: ['192.0.2.50:8080'],
    aiWindowBounds: { x: 100, y: 100, width: 520, height: 900 },
    // Settings that stay.
    language: 'ja',
    theme: 'light',
    whitelistCommands: ['show', 'display'],
    blacklistCommands: ['reload'],
    mcpEnabled: true,
    netbox,
    enabledFeatures: {
      'ai-chat': true,
      'log-viewer': false,
      'ping-monitor': true,
      'file-server': true,
      'web-browser': true,
      'interface-traffic': true,
    },
    dialogSizes: {
      settings: { width: 640, height: 560 },
      systemPrompt: { width: 700, height: 480 },
    },
  });

  it('drops every retired setting, the two retired feature flags and the System Prompt dialog size', async () => {
    const persisted = v40State();
    const s = await rehydrateFrom(persisted, 40);
    const state = s as unknown as Record<string, unknown>;

    // Everything in the payload except the settings that still exist must be gone,
    // so a key that falls off RETIRED_SETTINGS shows up here.
    const kept = ['language', 'theme', 'whitelistCommands', 'blacklistCommands', 'mcpEnabled', 'netbox', 'enabledFeatures', 'dialogSizes'];
    expect(Object.keys(persisted).filter((key) => !kept.includes(key) && key in state)).toEqual([]);
    expect(RETIRED_SETTINGS.filter((key) => key in state)).toEqual([]);
    expect(s.enabledFeatures).toEqual({
      'log-viewer': false,
      'ping-monitor': true,
      'file-server': true,
      'interface-traffic': true,
      'whois': true,
    });
    expect(s.dialogSizes).toEqual({ settings: { width: 640, height: 560 } });

    // What was written back is clean too, so the keys do not return on the next save.
    const saved = JSON.parse(localStorage.getItem('hotty-settings')!) as { state: Record<string, unknown>; version: number };
    expect(saved.version).toBe(43);
    expect(RETIRED_SETTINGS.filter((key) => key in saved.state)).toEqual([]);
    expect(saved.state.enabledFeatures).not.toHaveProperty('ai-chat');
    expect(saved.state.enabledFeatures).not.toHaveProperty('web-browser');
  });

  it('keeps the settings that still exist', async () => {
    const s = await rehydrateFrom(v40State(), 40);
    expect(s.language).toBe('ja');
    expect(s.theme).toBe('light');
    expect(s.whitelistCommands).toEqual(['show', 'display']);
    expect(s.blacklistCommands).toEqual(['reload']);
    expect(s.mcpEnabled).toBe(true);
    expect(s.netbox).toEqual(netbox);
  });

  it('removes the localStorage keys the removed features kept, and leaves the rest', async () => {
    for (const key of RETIRED_STORAGE_KEYS) localStorage.setItem(key, 'stale');
    localStorage.setItem('hotty_gemini_client_secret', 'client-secret');
    localStorage.setItem('hotty-bookmarks', JSON.stringify([{ id: 'b1', type: 'bookmark', name: 'Docs', url: 'https://example.com' }]));
    const hostTree = JSON.stringify([
      { id: 'h1', type: 'host', name: 'sw-01', entry: { protocol: 'ssh', host: '192.0.2.10', port: 22 } },
    ]);
    localStorage.setItem(STORAGE_KEYS.HOST_TREE, hostTree);

    await rehydrateFrom({ language: 'en' }, 40);

    expect(localStorage.getItem('hotty_gemini_client_secret')).toBeNull();
    expect(localStorage.getItem('hotty-bookmarks')).toBeNull();
    expect(RETIRED_STORAGE_KEYS.filter((key) => localStorage.getItem(key) !== null)).toEqual([]);
    expect(localStorage.getItem('hotty_host_tree')).toBe(hostTree);
  });
});

describe('settingsStore v42 migration (SNMP secrets move to the host tree)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('drops the secrets and the remember switch from the saved SNMP devices', async () => {
    const s = await rehydrateFrom({
      snmpDevices: [
        { host: '192.0.2.10', port: 161, version: 'v2c', remember: true, community: '[SAFE]x', sysName: 'sw-01' },
      ],
    }, 41);
    expect(s.snmpDevices).toHaveLength(1);
    expect(s.snmpDevices[0].host).toBe('192.0.2.10');
    expect(s.snmpDevices[0].sysName).toBe('sw-01');
    expect(JSON.stringify(s.snmpDevices)).not.toContain('[SAFE]');
    expect(s.snmpDevices[0]).not.toHaveProperty('remember');
  });
});

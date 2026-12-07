import { describe, it, expect, beforeEach, vi } from 'vitest';
import { STORAGE_KEYS } from '../constants/storage';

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

describe('settingsStore v29 migration (aiResponseLanguage)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('adopts an explicit legacy localStorage choice', async () => {
    // The pane only ever wrote this key on an explicit dropdown change, so a
    // present value is a deliberate user choice and must survive the move.
    localStorage.setItem(STORAGE_KEYS.GEMINI_LANGUAGE, 'Japanese');
    const s = await rehydrateFrom({ language: 'en' }, 28);
    expect(s.aiResponseLanguage).toBe('Japanese');
  });

  it("maps the legacy '日本語' value to the canonical option value", async () => {
    localStorage.setItem(STORAGE_KEYS.GEMINI_LANGUAGE, '日本語');
    const s = await rehydrateFrom({ language: 'ja' }, 28);
    expect(s.aiResponseLanguage).toBe('Japanese');
  });

  it("defaults to 'Auto' when the legacy key was never written", async () => {
    const s = await rehydrateFrom({ language: 'ja' }, 28);
    expect(s.aiResponseLanguage).toBe('Auto');
  });

  it('leaves the legacy localStorage entry in place (rollback safety)', async () => {
    localStorage.setItem(STORAGE_KEYS.GEMINI_LANGUAGE, 'French');
    await rehydrateFrom({ language: 'en' }, 28);
    expect(localStorage.getItem(STORAGE_KEYS.GEMINI_LANGUAGE)).toBe('French');
  });

  it('does not overwrite an already-migrated value', async () => {
    localStorage.setItem(STORAGE_KEYS.GEMINI_LANGUAGE, 'French');
    const s = await rehydrateFrom({ language: 'en', aiResponseLanguage: 'Korean' }, 29);
    expect(s.aiResponseLanguage).toBe('Korean');
  });
});

describe('settingsStore v30 migration (AI-initiated terminal sessions)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('seeds the safe defaults for a pre-v30 install', async () => {
    const s = await rehydrateFrom({ language: 'en', aiResponseLanguage: 'Auto' }, 29);
    expect(s.aiConnectPolicy).toBe('ask');
    expect(s.aiConnectReuseCredentials).toBe(false);
    expect(s.aiMaxWorkerSessionsPerTab).toBe(5);
    expect(s.aiWorkerIdleTimeoutMins).toBe(10);
    expect(s.aiLocalShellType).toBe('powershell');
  });

  // Security: an upgrade must never silently grant the AI permission to open a
  // shell on the user's PC. `aiConnectPolicy` is assigned unconditionally (not
  // `??=`) so a stray pre-v30 value cannot carry auto-open across the upgrade.
  it('forces aiConnectPolicy to ask on upgrade, even if a pre-v30 payload carried one', async () => {
    const s = await rehydrateFrom({ language: 'en', aiConnectPolicy: 'local-auto' }, 29);
    expect(s.aiConnectPolicy).toBe('ask');
  });

  it('leaves the other v30 keys alone when a pre-v30 payload already had them', async () => {
    const s = await rehydrateFrom(
      { language: 'en', aiConnectReuseCredentials: true, aiMaxWorkerSessionsPerTab: 2 },
      29,
    );
    expect(s.aiConnectReuseCredentials).toBe(true);
    expect(s.aiMaxWorkerSessionsPerTab).toBe(2);
  });

  it('keeps values that are already present', async () => {
    const s = await rehydrateFrom(
      { language: 'en', aiConnectPolicy: 'ask', aiConnectReuseCredentials: true, aiMaxWorkerSessionsPerTab: 2, aiWorkerIdleTimeoutMins: 0, aiLocalShellType: 'cmd' },
      30,
    );
    expect(s.aiConnectPolicy).toBe('ask');
    expect(s.aiConnectReuseCredentials).toBe(true);
    expect(s.aiMaxWorkerSessionsPerTab).toBe(2);
    expect(s.aiWorkerIdleTimeoutMins).toBe(0);
    expect(s.aiLocalShellType).toBe('cmd');
  });
});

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

describe('settingsStore v33 migration (AI Chat window)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('seeds the AI window preferences for a pre-v33 install', async () => {
    const s = await rehydrateFrom({ language: 'en' }, 32);
    // Off by default: an upgrade must not start pinning a window over
    // everything else without the user asking.
    expect(s.aiWindowAlwaysOnTop).toBe(false);
    // No remembered geometry yet, so the backend places the window itself.
    expect(s.aiWindowBounds).toBeNull();
  });

  it('keeps AI window preferences the user already set', async () => {
    const bounds = { x: 2100, y: 140, width: 520, height: 900 };
    const s = await rehydrateFrom(
      { language: 'en', aiWindowAlwaysOnTop: true, aiWindowBounds: bounds },
      32,
    );
    expect(s.aiWindowAlwaysOnTop).toBe(true);
    expect(s.aiWindowBounds).toEqual(bounds);
  });

  it('does not disturb settings from earlier versions', async () => {
    // The ladder is cumulative: a v18 install runs 19..33 in order.
    const s = await rehydrateFrom({ language: 'ja', theme: 'dark' }, 18);
    expect(s.language).toBe('ja');
    expect(s.aiWindowAlwaysOnTop).toBe(false);
    expect(s.netbox.baseUrl).toBe('');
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
    expect(s.snmpDevices).toEqual(devices);
  });
});

describe('settingsStore v38 migration (local AI server)', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('adds the local classifier choice as rules only, with no consented hosts', async () => {
    const s = await rehydrateFrom({ language: 'en', classifierStrategy: 'hybrid' }, 37);
    expect(s.classifierStrategyLocal).toBe('static');
    expect(s.aiLocalConsentHosts).toEqual([]);
    expect(s.localAiBaseUrl).toBe('');
    // The cloud choice is untouched.
    expect(s.classifierStrategy).toBe('hybrid');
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

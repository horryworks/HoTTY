import { describe, it, expect, beforeEach } from 'vitest';
import { useSettingsStore, RETIRED_SETTINGS } from './settingsStore';
import { DEFAULT_BLACKLIST, DEFAULT_WHITELIST } from '../utils/commandLists';

describe('settingsStore', () => {
  beforeEach(() => {
    useSettingsStore.getState().reset();
    localStorage.clear();
  });

  it('starts with defaults', () => {
    const s = useSettingsStore.getState();
    expect(s.globalEncoding).toBe('utf8');
    expect(s.fontSize).toBe(14);
    expect(s.sshKeepAliveInterval).toBe(10);
  });

  it('defaults SSH and Telnet connect timeouts to 5 seconds', () => {
    const s = useSettingsStore.getState();
    expect(s.sshConnectTimeoutSecs).toBe(5);
    expect(s.telnetConnectTimeoutSecs).toBe(5);
  });

  it("defaults fixedTerminalSizeMode to 'auto' and updates it", () => {
    // 'auto' is the recommended default: it pins only the device families that
    // actually latch their width, leaving normal hosts dynamic.
    expect(useSettingsStore.getState().fixedTerminalSizeMode).toBe('auto');
    useSettingsStore.getState().update('fixedTerminalSizeMode', 'on');
    expect(useSettingsStore.getState().fixedTerminalSizeMode).toBe('on');
    useSettingsStore.getState().update('fixedTerminalSizeMode', 'off');
    expect(useSettingsStore.getState().fixedTerminalSizeMode).toBe('off');
    useSettingsStore.getState().reset();
    expect(useSettingsStore.getState().fixedTerminalSizeMode).toBe('auto');
  });

  it('update mutates a single key', () => {
    useSettingsStore.getState().update('fontSize', 20);
    expect(useSettingsStore.getState().fontSize).toBe(20);
  });

  it('reset restores defaults', () => {
    useSettingsStore.getState().update('fontSize', 99);
    useSettingsStore.getState().reset();
    expect(useSettingsStore.getState().fontSize).toBe(14);
  });

  it('defaults to the dark theme', () => {
    expect(useSettingsStore.getState().theme).toBe('dark');
  });

  it('defaults the UI language to English', () => {
    expect(useSettingsStore.getState().language).toBe('en');
  });

  it('updates the language field', () => {
    useSettingsStore.getState().update('language', 'ja');
    expect(useSettingsStore.getState().language).toBe('ja');
  });

  it('defaults pane background to color mode with no image', () => {
    const s = useSettingsStore.getState();
    expect(s.paneBackgroundMode).toBe('color');
    expect(s.paneBackgroundImage).toBe('');
  });

  it('updates pane background mode and image', () => {
    useSettingsStore.getState().update('paneBackgroundMode', 'image');
    useSettingsStore.getState().update('paneBackgroundImage', 'http://hottybg.localhost/0123456789abcdef0123456789abcdef.png');
    expect(useSettingsStore.getState().paneBackgroundMode).toBe('image');
    expect(useSettingsStore.getState().paneBackgroundImage).toBe('http://hottybg.localhost/0123456789abcdef0123456789abcdef.png');
  });

  it('carries none of the settings v2.2 retired, but keeps the MCP command lists', () => {
    const s = useSettingsStore.getState() as unknown as Record<string, unknown>;
    expect(RETIRED_SETTINGS.filter((key) => key in s)).toEqual([]);
    expect(Object.keys(useSettingsStore.getState().enabledFeatures).sort()).toEqual([
      'file-server',
      'interface-traffic',
      'log-viewer',
      'ping-monitor',
      'whois',
    ]);
    // The approval dialog's safety verdict still reads these.
    expect(s.whitelistCommands).toEqual(DEFAULT_WHITELIST);
    expect(s.blacklistCommands).toEqual(DEFAULT_BLACKLIST);
    expect(s.mcpEnabled).toBe(false);
  });

  it('updates the theme field', () => {
    useSettingsStore.getState().update('theme', 'light');
    expect(useSettingsStore.getState().theme).toBe('light');
  });

  it('defaults logging to disabled with empty path', () => {
    const s = useSettingsStore.getState();
    expect(s.loggingEnabled).toBe(false);
    expect(s.loggingPath).toBe('');
  });

  it('updates logging settings', () => {
    useSettingsStore.getState().update('loggingEnabled', true);
    expect(useSettingsStore.getState().loggingEnabled).toBe(true);

    useSettingsStore.getState().update('loggingPath', 'C:\\logs');
    expect(useSettingsStore.getState().loggingPath).toBe('C:\\logs');
  });

  it('defaults the GCP IAP username override to blank (auto-detect)', () => {
    expect(useSettingsStore.getState().gcpIapUsername).toBe('');
  });

  it('updates the GCP IAP username override', () => {
    useSettingsStore.getState().update('gcpIapUsername', 'alice');
    expect(useSettingsStore.getState().gcpIapUsername).toBe('alice');

    useSettingsStore.getState().update('gcpIapUsername', '');
    expect(useSettingsStore.getState().gcpIapUsername).toBe('');
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';

const writeText = vi.fn();
const readText = vi.fn();
const mockInvoke = vi.fn();
const dialogOpenMock = vi.fn();

vi.mock('@tauri-apps/plugin-clipboard-manager', () => ({
  writeText: (t: string) => writeText(t),
  readText: () => readText(),
}));

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockInvoke(...args),
}));
vi.mock('@tauri-apps/api/app', () => ({ getVersion: vi.fn().mockResolvedValue('0.0.0') }));
vi.mock('@tauri-apps/api/event', () => ({ listen: vi.fn() }));
vi.mock('@tauri-apps/api/webviewWindow', () => ({
  getCurrentWebviewWindow: () => ({ setTitle: vi.fn() }),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({
  ask: vi.fn(),
  open: (...args: unknown[]) => dialogOpenMock(...args),
}));

import { listen } from '@tauri-apps/api/event';
import { tauriService, isEncrypted } from './tauriService';
import type { SshHostKeyPromptPayload } from '../types/appTypes';

/** listen() options for an event addressed to this window (label is 'main' under Vitest). */
const THIS_WINDOW_ONLY = { target: { kind: 'WebviewWindow', label: 'main' } };

describe('tauriService clipboard wrappers', () => {
  beforeEach(() => {
    writeText.mockReset();
    readText.mockReset();
  });

  it('writeClipboard forwards strings to the plugin', async () => {
    writeText.mockResolvedValue(undefined);
    await tauriService.writeClipboard('hello');
    expect(writeText).toHaveBeenCalledWith('hello');
  });

  it('writeClipboard skips empty strings', async () => {
    await tauriService.writeClipboard('');
    expect(writeText).not.toHaveBeenCalled();
  });

  it('writeClipboard skips payloads over 10 MB', async () => {
    const big = 'a'.repeat(10 * 1024 * 1024 + 1);
    await tauriService.writeClipboard(big);
    expect(writeText).not.toHaveBeenCalled();
  });

  it('readClipboard returns empty string when plugin returns null', async () => {
    readText.mockResolvedValue(null);
    await expect(tauriService.readClipboard()).resolves.toBe('');
  });

  it('readClipboard returns the plugin value', async () => {
    readText.mockResolvedValue('hi');
    await expect(tauriService.readClipboard()).resolves.toBe('hi');
  });
});

describe('tauriService system commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('listSerialPorts invokes the correct command', async () => {
    mockInvoke.mockResolvedValue([{ path: 'COM3', displayName: 'COM3' }]);
    const result = await tauriService.listSerialPorts();
    expect(mockInvoke).toHaveBeenCalledWith('list_serial_ports');
    expect(result).toEqual([{ path: 'COM3', displayName: 'COM3' }]);
  });

  it('listWslDistributions invokes the correct command', async () => {
    mockInvoke.mockResolvedValue(['Ubuntu', 'Debian']);
    const result = await tauriService.listWslDistributions();
    expect(mockInvoke).toHaveBeenCalledWith('list_wsl_distributions');
    expect(result).toEqual(['Ubuntu', 'Debian']);
  });

  it('detectGitBash invokes the correct command', async () => {
    mockInvoke.mockResolvedValue('C:\\Program Files\\Git\\bin\\bash.exe');
    const result = await tauriService.detectGitBash();
    expect(mockInvoke).toHaveBeenCalledWith('detect_git_bash');
    expect(result).toBe('C:\\Program Files\\Git\\bin\\bash.exe');
  });

  it('detectGitBash returns null when not found', async () => {
    mockInvoke.mockResolvedValue(null);
    const result = await tauriService.detectGitBash();
    expect(result).toBeNull();
  });

  it('listSystemFonts invokes the correct command', async () => {
    mockInvoke.mockResolvedValue([{ family: 'Consolas' }]);
    const result = await tauriService.listSystemFonts();
    expect(mockInvoke).toHaveBeenCalledWith('list_system_fonts');
    expect(result).toEqual([{ family: 'Consolas' }]);
  });

  it('focusWindow invokes the correct command', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.focusWindow();
    expect(mockInvoke).toHaveBeenCalledWith('focus_window');
  });

  it('setTitleBarColors passes both colours', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.setTitleBarColors('#252526', null);
    expect(mockInvoke).toHaveBeenCalledWith('set_title_bar_colors', { background: '#252526', text: null });
  });

  it('openDebugLogFolder invokes the correct command', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.openDebugLogFolder();
    expect(mockInvoke).toHaveBeenCalledWith('open_debug_log_folder');
  });
});

describe('tauriService DPAPI commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('dpapiEncrypt invokes with plaintext', async () => {
    mockInvoke.mockResolvedValue('[SAFE]abc123');
    const result = await tauriService.dpapiEncrypt('secret');
    expect(mockInvoke).toHaveBeenCalledWith('dpapi_encrypt', { plaintext: 'secret' });
    expect(result).toBe('[SAFE]abc123');
  });

  it('dpapiDecrypt invokes with ciphertext', async () => {
    mockInvoke.mockResolvedValue('secret');
    const result = await tauriService.dpapiDecrypt('[SAFE]abc123');
    expect(mockInvoke).toHaveBeenCalledWith('dpapi_decrypt', { ciphertext: '[SAFE]abc123' });
    expect(result).toBe('secret');
  });

  it('dpapiEncryptBatch invokes with values array', async () => {
    mockInvoke.mockResolvedValue(['[SAFE]a', '[SAFE]b']);
    const result = await tauriService.dpapiEncryptBatch(['x', 'y']);
    expect(mockInvoke).toHaveBeenCalledWith('dpapi_encrypt_batch', { values: ['x', 'y'] });
    expect(result).toEqual(['[SAFE]a', '[SAFE]b']);
  });

  it('dpapiDecryptBatch invokes with values array', async () => {
    mockInvoke.mockResolvedValue(['x', 'y']);
    const result = await tauriService.dpapiDecryptBatch(['[SAFE]a', '[SAFE]b']);
    expect(mockInvoke).toHaveBeenCalledWith('dpapi_decrypt_batch', { values: ['[SAFE]a', '[SAFE]b'] });
    expect(result).toEqual(['x', 'y']);
  });

});

describe('tauriService logging commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('logDebug invokes with level, category, and message', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.logDebug('info', 'app', 'started');
    expect(mockInvoke).toHaveBeenCalledWith('log_debug', {
      level: 'info',
      category: 'app',
      message: 'started',
    });
  });

  it('logDebug redacts credential-like fields before forwarding', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.logDebug('error', 'auth', 'login failed: password=hunter2 token=abc');
    const callArgs = mockInvoke.mock.calls[0][1] as { message: string };
    expect(callArgs.message).not.toContain('hunter2');
    expect(callArgs.message).not.toContain('abc');
    expect(callArgs.message).toContain('<redacted>');
  });

});

describe('tauriService file dialog commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('selectImage invokes the correct command', async () => {
    mockInvoke.mockResolvedValue('/path/to/image.png');
    const result = await tauriService.selectImage();
    expect(mockInvoke).toHaveBeenCalledWith('select_image');
    expect(result).toBe('/path/to/image.png');
  });

  it('selectImage returns null when cancelled', async () => {
    mockInvoke.mockResolvedValue(null);
    const result = await tauriService.selectImage();
    expect(result).toBeNull();
  });

  it('selectFolder invokes the correct command', async () => {
    mockInvoke.mockResolvedValue('/path/to/folder');
    const result = await tauriService.selectFolder();
    expect(mockInvoke).toHaveBeenCalledWith('select_folder');
    expect(result).toBe('/path/to/folder');
  });

  it('selectFolder returns null when cancelled', async () => {
    mockInvoke.mockResolvedValue(null);
    const result = await tauriService.selectFolder();
    expect(result).toBeNull();
  });

  it('confirmLogDir invokes confirm_log_dir with the path', async () => {
    mockInvoke.mockResolvedValue(true);
    const result = await tauriService.confirmLogDir('/tmp/logs');
    expect(mockInvoke).toHaveBeenCalledWith('confirm_log_dir', { path: '/tmp/logs' });
    expect(result).toBe(true);
  });

  it('confirmLogDir returns false when the user declines', async () => {
    mockInvoke.mockResolvedValue(false);
    const result = await tauriService.confirmLogDir('/tmp/logs');
    expect(result).toBe(false);
  });

  // selectFile is the one picker with no backend command behind it — it wraps
  // the dialog plugin so components do not import a Tauri API themselves.
  it('selectFile asks the dialog plugin for a single file and returns the path', async () => {
    dialogOpenMock.mockReset();
    dialogOpenMock.mockResolvedValue('C:/keys/id_ed25519');
    const result = await tauriService.selectFile('Select private key');
    expect(dialogOpenMock).toHaveBeenCalledWith({
      multiple: false,
      directory: false,
      title: 'Select private key',
    });
    expect(result).toBe('C:/keys/id_ed25519');
  });

  it('selectFile returns null when cancelled', async () => {
    dialogOpenMock.mockReset();
    dialogOpenMock.mockResolvedValue(null);
    expect(await tauriService.selectFile('Select private key')).toBeNull();
  });

  it('selectFile returns null rather than an array if multiple paths come back', async () => {
    dialogOpenMock.mockReset();
    dialogOpenMock.mockResolvedValue(['/a', '/b']);
    expect(await tauriService.selectFile('Select private key')).toBeNull();
  });
});

describe('tauriService pickers and links', () => {
  it('selectImage returns the URL the backend gives for the copied image', async () => {
    mockInvoke.mockResolvedValue('http://hottybg.localhost/0123456789abcdef0123456789abcdef.png');
    expect(await tauriService.selectImage()).toBe(
      'http://hottybg.localhost/0123456789abcdef0123456789abcdef.png',
    );
    expect(mockInvoke).toHaveBeenCalledWith('select_image');
  });

  it('openExternal forwards the URL to open_external', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.openExternal('https://github.com/horryworks/HoTTY');
    expect(mockInvoke).toHaveBeenCalledWith('open_external', {
      url: 'https://github.com/horryworks/HoTTY',
    });
  });
});

describe('tauriService theme commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('getThemes invokes the correct command', async () => {
    const themes = {
      dark: { name: 'Dark', variables: { 'bg-primary': '#000' }, terminal: { foreground: '#fff', background: '#000', backgroundInactive: '#000', paneBackground: '#000' } },
    };
    mockInvoke.mockResolvedValue(themes);
    const result = await tauriService.getThemes();
    expect(mockInvoke).toHaveBeenCalledWith('get_themes');
    expect(result).toEqual(themes);
  });

  it('saveCustomTheme invokes with key and data', async () => {
    const themeData = {
      name: 'My Theme',
      variables: { 'bg-primary': '#111' },
      terminal: { foreground: '#fff', background: '#000', backgroundInactive: '#000', paneBackground: '#000' },
    };
    mockInvoke.mockResolvedValue({ success: true });
    const result = await tauriService.saveCustomTheme('my-theme', themeData);
    expect(mockInvoke).toHaveBeenCalledWith('save_custom_theme', { themeKey: 'my-theme', themeData });
    expect(result).toEqual({ success: true });
  });

  it('deleteCustomTheme invokes with key', async () => {
    mockInvoke.mockResolvedValue({ success: true });
    const result = await tauriService.deleteCustomTheme('old-theme');
    expect(mockInvoke).toHaveBeenCalledWith('delete_custom_theme', { themeKey: 'old-theme' });
    expect(result).toEqual({ success: true });
  });
});

describe('tauriService session logging commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('updateSessionLogging invokes with loggingEnabled and loggingPath', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.updateSessionLogging(true, 'C:\\logs');
    expect(mockInvoke).toHaveBeenCalledWith('update_session_logging', {
      loggingEnabled: true,
      loggingPath: 'C:\\logs',
    });
  });
});

describe('tauriService log viewer commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('listLogFiles invokes with folderPath', async () => {
    const result = { files: [{ name: 'test.txt', path: '/logs/test.txt', mtime: 1700000000000, size: 1024 }] };
    mockInvoke.mockResolvedValue(result);
    const res = await tauriService.listLogFiles('/logs');
    expect(mockInvoke).toHaveBeenCalledWith('list_log_files', { folderPath: '/logs' });
    expect(res).toEqual(result);
  });

  it('listLogFiles handles error response', async () => {
    const result = { error: 'access denied' };
    mockInvoke.mockResolvedValue(result);
    const res = await tauriService.listLogFiles('/forbidden');
    expect(res).toEqual(result);
  });

  it('readLogFile invokes with filePath', async () => {
    const result = { content: 'log content here' };
    mockInvoke.mockResolvedValue(result);
    const res = await tauriService.readLogFile('/logs/test.txt');
    expect(mockInvoke).toHaveBeenCalledWith('read_log_file', { filePath: '/logs/test.txt' });
    expect(res).toEqual(result);
  });

  it('readLogFile handles error response', async () => {
    const result = { error: 'file too large' };
    mockInvoke.mockResolvedValue(result);
    const res = await tauriService.readLogFile('/logs/huge.txt');
    expect(res).toEqual(result);
  });
});

describe('tauriService host tree commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('exportHtree invokes with data and password', async () => {
    mockInvoke.mockResolvedValue({ success: true });
    const result = await tauriService.exportHtree('[{"id":"1"}]', 'pass', true);
    expect(mockInvoke).toHaveBeenCalledWith('export_htree', {
      data: '[{"id":"1"}]',
      password: 'pass',
      includeSecrets: true,
    });
    expect(result).toEqual({ success: true });
  });

  it('exportHtree handles cancellation', async () => {
    mockInvoke.mockResolvedValue({ success: false, error: 'export cancelled' });
    const result = await tauriService.exportHtree('[]', 'pass', false);
    expect(result).toEqual({ success: false, error: 'export cancelled' });
  });

  it('selectImportFile invokes the correct command', async () => {
    mockInvoke.mockResolvedValue('/path/to/hosts.htree');
    const result = await tauriService.selectImportFile();
    expect(mockInvoke).toHaveBeenCalledWith('select_import_file');
    expect(result).toBe('/path/to/hosts.htree');
  });

  it('selectImportFile returns null when cancelled', async () => {
    mockInvoke.mockResolvedValue(null);
    const result = await tauriService.selectImportFile();
    expect(result).toBeNull();
  });

  it('decryptImportFile invokes with password', async () => {
    const json = '[{"id":"1","type":"folder","name":"Test"}]';
    mockInvoke.mockResolvedValue({ data: json, unreadable: 0 });
    const result = await tauriService.decryptImportFile('mypass');
    expect(mockInvoke).toHaveBeenCalledWith('decrypt_import_file', { password: 'mypass' });
    expect(result).toEqual({ data: json, unreadable: 0 });
  });
});

describe('tauriService SSH algorithm commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('getSshAlgorithms invokes the correct command', async () => {
    const algorithms = {
      kex: [{ name: 'curve25519-sha256', enabled: true }],
      cipher: [{ name: 'aes256-ctr', enabled: true }],
    };
    mockInvoke.mockResolvedValue(algorithms);
    const result = await tauriService.getSshAlgorithms();
    expect(mockInvoke).toHaveBeenCalledWith('get_ssh_algorithms');
    expect(result).toEqual(algorithms);
  });

  it('saveSshAlgorithms invokes with algorithms data', async () => {
    const algorithms = {
      kex: [{ name: 'curve25519-sha256', enabled: true }],
      cipher: [{ name: 'aes256-ctr', enabled: false }],
      serverHostKey: [{ name: 'ssh-ed25519', enabled: true }],
      hmac: [{ name: 'hmac-sha2-256', enabled: true }],
    };
    mockInvoke.mockResolvedValue(true);
    const result = await tauriService.saveSshAlgorithms(algorithms);
    expect(mockInvoke).toHaveBeenCalledWith('save_ssh_algorithms', { algorithms });
    expect(result).toBe(true);
  });
});

describe('tauriService ping monitor commands', () => {
  beforeEach(() => {
    mockInvoke.mockReset();
  });

  it('pingMonitorStart invokes with all parameters', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.pingMonitorStart('s1', ['google.com'], 5000, true, '/logs');
    expect(mockInvoke).toHaveBeenCalledWith('ping_monitor_start', {
      sessionId: 's1',
      targets: ['google.com'],
      intervalMs: 5000,
      loggingEnabled: true,
      loggingPath: '/logs',
    });
  });

  it('pingMonitorStop invokes with sessionId', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.pingMonitorStop('s1');
    expect(mockInvoke).toHaveBeenCalledWith('ping_monitor_stop', { sessionId: 's1' });
  });

  it('pingMonitorUpdateTargets invokes with sessionId and targets', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.pingMonitorUpdateTargets('s1', ['8.8.8.8']);
    expect(mockInvoke).toHaveBeenCalledWith('ping_monitor_update_targets', {
      sessionId: 's1',
      targets: ['8.8.8.8'],
    });
  });

  it('pingMonitorUpdateInterval invokes with sessionId and intervalMs', async () => {
    mockInvoke.mockResolvedValue(undefined);
    await tauriService.pingMonitorUpdateInterval('s1', 10000);
    expect(mockInvoke).toHaveBeenCalledWith('ping_monitor_update_interval', {
      sessionId: 's1',
      intervalMs: 10000,
    });
  });
});

describe('isEncrypted', () => {
  it('returns true for DPAPI-prefixed strings', () => {
    expect(isEncrypted('[DPAPI]abc123')).toBe(true);
  });

  it('returns true for SAFE-prefixed strings', () => {
    expect(isEncrypted('[SAFE]xyz789')).toBe(true);
  });

  it('returns false for plaintext strings', () => {
    expect(isEncrypted('plaintext')).toBe(false);
  });

  it('returns false for empty string', () => {
    expect(isEncrypted('')).toBe(false);
  });

  it('returns false for partial prefix', () => {
    expect(isEncrypted('[DPAP')).toBe(false);
    expect(isEncrypted('[SAF')).toBe(false);
  });
});

describe('tauriService event listeners', () => {
  const listenMock = vi.mocked(listen);

  beforeEach(() => {
    listenMock.mockReset();
  });

  it('onSshKnownHostsWarning subscribes to ssh-known-hosts-warning and forwards the message', async () => {
    let captured: ((e: { payload: string }) => void) | undefined;
    const unlisten = vi.fn();
    listenMock.mockImplementation((_event, handler) => {
      captured = handler as (e: { payload: string }) => void;
      return Promise.resolve(unlisten);
    });

    const cb = vi.fn();
    const result = await tauriService.onSshKnownHostsWarning(cb);

    expect(listenMock).toHaveBeenCalledWith(
      'ssh-known-hosts-warning',
      expect.any(Function),
      THIS_WINDOW_ONLY,
    );
    expect(result).toBe(unlisten);

    const message = 'Could not save host key for example.com:22: Access denied to the known_hosts file';
    captured?.({ payload: message });
    expect(cb).toHaveBeenCalledWith(message);
  });

  // A bare listen() hears events addressed to every window, so a host-key
  // prompt for a terminal in one window popped up in the AI Chat window too —
  // where it could be neither answered nor closed.
  it('onSshHostKeyPrompt listens only for prompts addressed to this window', async () => {
    let captured: ((e: { payload: SshHostKeyPromptPayload }) => void) | undefined;
    listenMock.mockImplementation((_event, handler) => {
      captured = handler as (e: { payload: SshHostKeyPromptPayload }) => void;
      return Promise.resolve(vi.fn());
    });

    const cb = vi.fn();
    await tauriService.onSshHostKeyPrompt(cb);

    expect(listenMock).toHaveBeenCalledWith('ssh-host-key-prompt', expect.any(Function), THIS_WINDOW_ONLY);
    const payload: SshHostKeyPromptPayload = {
      sessionId: 'sess-1',
      host: 'example.com',
      port: 22,
      keyType: 'ssh-ed25519',
      fingerprint: 'SHA256:deadbeef',
      kind: 'new',
    };
    captured?.({ payload });
    expect(cb).toHaveBeenCalledWith(payload);
  });

  it('onIapVmStartPrompt listens only for prompts addressed to this window', async () => {
    listenMock.mockResolvedValue(vi.fn());

    await tauriService.onIapVmStartPrompt(vi.fn());

    expect(listenMock).toHaveBeenCalledWith('iap-vm-start-prompt', expect.any(Function), THIS_WINDOW_ONLY);
  });
});

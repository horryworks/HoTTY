import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import {
  McpToolRunner,
  McpRefusal,
  capText,
  cleanPurpose,
  MAX_TEXT_CHARS,
  SETTLE_MAX_MS,
  type McpApi,
  type McpTab,
} from './mcpTools';
import type { HostTreeNode, McpRequest } from '../types/appTypes';
import type { AnyConfig } from '../hooks/useSessionManager';

/** A buffer stand-in: rows of text, a cursor on the last row, markers by row. */
function fakeTerm(rows: string[], screenRows = 5) {
  const state = { rows: [...rows] };
  const marks: { line: number; isDisposed: boolean; dispose: () => void }[] = [];
  const term = {
    rows: screenRows,
    get buffer() {
      const len = state.rows.length;
      const baseY = Math.max(0, len - screenRows);
      return {
        active: {
          length: len,
          baseY,
          cursorY: len - 1 - baseY,
          cursorX: 0,
          getLine: (y: number) =>
            y < len ? { isWrapped: false, translateToString: () => state.rows[y] } : undefined,
        },
      };
    },
    registerMarker: () => {
      const m = { line: state.rows.length - 1, isDisposed: false, dispose: () => { m.isDisposed = true; } };
      marks.push(m);
      return m;
    },
  };
  return { term: term as unknown as Terminal, push: (...l: string[]) => state.rows.push(...l) };
}

const TAB: McpTab = { sessionId: 's1', name: 'core-sw', pane: 1, protocol: 'ssh', host: '192.0.2.10', status: 'connected' };

const HOSTS: HostTreeNode[] = [
  {
    id: 'f1',
    type: 'folder',
    name: 'site-a',
    children: [
      {
        id: 'h1',
        type: 'host',
        name: 'sw-01',
        entry: { protocol: 'ssh', host: '192.0.2.1', port: 22, username: 'alice', password: 'hunter2' },
      },
      { id: 'h2', type: 'host', name: 'vm-01', entry: { protocol: 'gcloud-iap', host: 'vm-01', port: 22 } },
    ],
  },
];

function setup(rows: string[] = ['$ show run', 'hostname sw-01', 'password 0 hunter2', 'sw-01#']) {
  const t = fakeTerm(rows);
  const api: McpApi = {
    listTabs: () => [TAB],
    terminal: (id) => (id === 's1' ? t.term : undefined),
    hostTree: () => HOSTS,
    logging: () => ({ enabled: true, path: 'C:/logs' }),
    classifierLists: () => ({ whitelist: ['show'], blacklist: ['reload'] }),
    listLogFiles: vi.fn(async () => ({
      files: [
        { name: 'old.txt', path: 'C:/logs/old.txt', mtime: 1, size: 10 },
        { name: 'new.txt', path: 'C:/logs/new.txt', mtime: 2, size: 20 },
      ],
    })),
    readLogFile: vi.fn(async () => ({ content: 'a\nb\nsecret: abc\nd' })),
    focusTab: vi.fn(),
    sendInput: vi.fn(async () => {}),
    closeTab: vi.fn(async () => {}),
    hostConfig: vi.fn(async (n: HostTreeNode) =>
      n.entry?.protocol === 'ssh' ? { protocol: 'ssh' as const, config: { host: n.entry.host, port: 22, username: 'alice' } as AnyConfig } : null,
    ),
    openTab: vi.fn(() => 'new-id'),
    localShells: vi.fn(async () => ({ wslDistros: ['Ubuntu'], gitBashPath: 'C:/Program Files/Git/bin/bash.exe' })),
    openLocalShell: vi.fn(() => 'shell-id'),
    approve: vi.fn(async () => true),
  };
  return { api, runner: new McpToolRunner(api), push: t.push };
}

/** Run a send_command under fake timers, letting its wait for output run out. */
async function settled<T>(p: Promise<T>): Promise<T> {
  await vi.advanceTimersByTimeAsync(SETTLE_MAX_MS + 1000);
  return p;
}

const call = (tool: McpRequest['tool'], args: Record<string, unknown> = {}): McpRequest => ({ requestId: 1, tool, args });

describe('McpToolRunner — reading', () => {
  it('lists tabs with the shared logging state', async () => {
    const { runner } = setup();
    const r = (await runner.run(call('list_sessions'))) as { sessions: unknown[]; loggingEnabled: boolean };
    expect(r.sessions).toEqual([
      { session_id: 's1', name: 'core-sw', pane: 1, protocol: 'ssh', host: '192.0.2.10', status: 'connected' },
    ]);
    expect(r.loggingEnabled).toBe(true);
  });

  it('reads the screen with secrets redacted', async () => {
    const { runner } = setup();
    const text = (await runner.run(call('read_screen', { session_id: 's1', lines: 3 }))) as string;
    expect(text.split('\n')).toHaveLength(3);
    expect(text).toContain('sw-01#');
    expect(text).not.toContain('hunter2');
  });

  it('read_new_output returns only what arrived since the last read', async () => {
    const { runner, push } = setup();
    const first = (await runner.run(call('read_new_output', { session_id: 's1' }))) as string;
    expect(first).toContain('first read');
    push('show clock', '12:00:00', 'sw-01#');
    const next = (await runner.run(call('read_new_output', { session_id: 's1' }))) as string;
    expect(next).toContain('12:00:00');
    expect(next).not.toContain('hostname');
  });

  it('refuses an unknown tab', async () => {
    const { runner } = setup();
    await expect(runner.run(call('read_screen', { session_id: 'nope' }))).rejects.toBeInstanceOf(McpRefusal);
  });

  it('lists hosts with their folder and without credentials', async () => {
    const { runner } = setup();
    const r = await runner.run(call('list_hosts', { query: 'sw' }));
    expect(r).toEqual({
      hosts: [{ host_id: 'h1', name: 'sw-01', folder: 'site-a', protocol: 'ssh', host: '192.0.2.1', port: 22 }],
      local_shells: [],
    });
    expect(JSON.stringify(r)).not.toContain('hunter2');
    expect(JSON.stringify(r)).not.toContain('alice');
  });

  it('lists the local shells this PC has, without the Git Bash path', async () => {
    const { runner } = setup();
    const r = (await runner.run(call('list_hosts'))) as { local_shells: unknown[] };
    expect(r.local_shells).toEqual([
      { host_id: 'local:powershell', name: 'PowerShell', protocol: 'powershell' },
      { host_id: 'local:cmd', name: 'Command Prompt', protocol: 'cmd' },
      { host_id: 'local:wsl:Ubuntu', name: 'WSL Ubuntu', protocol: 'wsl' },
      { host_id: 'local:git-bash', name: 'Git Bash', protocol: 'git-bash' },
    ]);
    expect(JSON.stringify(r)).not.toContain('bash.exe');
  });

  it('leaves out WSL and Git Bash when they are not installed', async () => {
    const { runner, api } = setup();
    vi.mocked(api.localShells).mockResolvedValueOnce({ wslDistros: [], gitBashPath: null });
    const r = (await runner.run(call('list_hosts'))) as { local_shells: { host_id: string }[] };
    expect(r.local_shells.map((s) => s.host_id)).toEqual(['local:powershell', 'local:cmd']);
  });

  it('filters the local shells by the query too', async () => {
    const { runner } = setup();
    const r = (await runner.run(call('list_hosts', { query: 'wsl' }))) as { hosts: unknown[]; local_shells: { host_id: string }[] };
    expect(r.hosts).toEqual([]);
    expect(r.local_shells.map((s) => s.host_id)).toEqual(['local:wsl:Ubuntu']);
  });

  it('lists logs newest first and reads the tail redacted', async () => {
    const { runner } = setup();
    const r = (await runner.run(call('list_logs'))) as { files: { name: string }[] };
    expect(r.files.map((f) => f.name)).toEqual(['new.txt', 'old.txt']);
    const text = (await runner.run(call('read_log', { path: 'C:/logs/new.txt', tail_lines: 2 }))) as string;
    expect(text.split('\n')).toHaveLength(2);
    expect(text).not.toContain('abc');
  });

  it('refuses a log path that list_logs would not return', async () => {
    const { runner, api } = setup();
    await expect(runner.run(call('read_log', { path: 'C:/other/approved/notes.txt' }))).rejects.toThrow('list_logs');
    await expect(runner.run(call('read_log', { path: 'C:/logs/../secret.txt' }))).rejects.toThrow('list_logs');
    expect(api.readLogFile).not.toHaveBeenCalled();
  });
});

describe('McpToolRunner — writing', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('sends a command only after approval, with the classifier verdict shown', async () => {
    vi.useFakeTimers();
    const { runner, api } = setup();
    await settled(runner.run(call('send_command', { session_id: 's1', command: 'show version' })));
    expect(api.approve).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'command', target: 'core-sw', pane: 1, detail: 'show version', lastLine: 'sw-01#' }),
    );
    expect(api.sendInput).toHaveBeenCalledWith('s1', 'show version\r');
  });

  it('passes the name of the calling app on to the approval dialog', async () => {
    vi.useFakeTimers();
    const { runner, api } = setup();
    await settled(runner.run({ ...call('send_command', { session_id: 's1', command: 'show clock' }), client: 'Cursor 1.2' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'command', client: 'Cursor 1.2' }));
  });

  it("shows the app's stated purpose in the approval, cleaned to one line", async () => {
    vi.useFakeTimers();
    const { runner, api } = setup();
    await settled(
      runner.run(call('send_command', { session_id: 's1', command: 'show clock', purpose: ' Check\nthe time\u202E ' })),
    );
    expect(api.approve).toHaveBeenLastCalledWith(expect.objectContaining({ purpose: 'Check the time' }));
    await runner.run(call('disconnect', { session_id: 's1', purpose: 'Done here' }));
    expect(api.approve).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'disconnect', purpose: 'Done here' }));
  });

  it('tags the approval with its request id, so a cancel of that call can drop it', async () => {
    vi.useFakeTimers();
    const { runner, api } = setup();
    await settled(runner.run({ ...call('send_command', { session_id: 's1', command: 'show clock' }), requestId: 42 }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ requestId: 42 }));
  });

  it('leaves purpose out when the app gave none', async () => {
    vi.useFakeTimers();
    const { runner, api } = setup();
    await settled(runner.run(call('send_command', { session_id: 's1', command: 'show clock' })));
    expect(vi.mocked(api.approve).mock.calls[0][0]).not.toHaveProperty('purpose');
  });

  it('returns the output once the tab goes quiet', async () => {
    vi.useFakeTimers();
    const { runner, api, push } = setup();
    vi.mocked(api.sendInput).mockImplementation(async () => {
      setTimeout(() => push('show clock'), 300);
      setTimeout(() => push('12:00:00 JST Mon Dec 1 2026', 'sw-01#'), 700);
    });
    const p = runner.run(call('send_command', { session_id: 's1', command: 'show clock' }));
    await vi.advanceTimersByTimeAsync(2500);
    const out = (await p) as string;
    expect(out).toContain('12:00:00 JST');
    expect(out.trim().endsWith('sw-01#')).toBe(true);
    expect(out).not.toContain('no prompt yet');
    // The read position moved past it: nothing new to read now.
    const again = (await runner.run(call('read_new_output', { session_id: 's1' }))) as string;
    expect(again).not.toContain('12:00:00');
  });

  it('says so when the output does not settle in time', async () => {
    vi.useFakeTimers();
    const { runner, api, push } = setup();
    vi.mocked(api.sendInput).mockImplementation(async () => {
      let n = 0;
      const tick = () => {
        push(`reply ${n++}`);
        setTimeout(tick, 200);
      };
      setTimeout(tick, 200);
    });
    const out = (await settled(runner.run(call('send_command', { session_id: 's1', command: 'ping 192.0.2.1' })))) as string;
    expect(out).toContain('reply 0');
    expect(out).toContain('no prompt yet');
    vi.clearAllTimers();
  });

  it('a pause in the output is not the end while no prompt has come back', async () => {
    vi.useFakeTimers();
    const { runner, api, push } = setup();
    vi.mocked(api.sendInput).mockImplementation(async () => {
      // One line a second, like ping: each gap is longer than the quiet window.
      let n = 0;
      const tick = () => {
        push(`Reply from 192.0.2.1: time=1ms TTL=64 n${n++}`);
        setTimeout(tick, 1000);
      };
      setTimeout(tick, 100);
    });
    const out = (await settled(runner.run(call('send_command', { session_id: 's1', command: 'ping -t 192.0.2.1' })))) as string;
    expect(out).toContain('n3');
    expect(out).toContain('no prompt yet');
    vi.clearAllTimers();
  });

  it('a prompt that changed still counts as done', async () => {
    vi.useFakeTimers();
    const { runner, api, push } = setup();
    vi.mocked(api.sendInput).mockImplementation(async () => {
      setTimeout(() => push('configure terminal', 'sw-01(config)#'), 200);
    });
    const p = runner.run(call('send_command', { session_id: 's1', command: 'configure terminal' }));
    await vi.advanceTimersByTimeAsync(1500);
    const out = (await p) as string;
    expect(out.trim().endsWith('sw-01(config)#')).toBe(true);
    expect(out).not.toContain('no prompt yet');
  });

  it('the echo of a command that ends in a prompt character is not the prompt', async () => {
    vi.useFakeTimers();
    const { runner, api, push } = setup();
    vi.mocked(api.sendInput).mockImplementation(async () => {
      // A slow device: only the echo arrives within the wait.
      setTimeout(() => push('sw-01#show run | include #'), 200);
    });
    const out = (await settled(
      runner.run(call('send_command', { session_id: 's1', command: 'show run | include #' })),
    )) as string;
    expect(out).toContain('no prompt yet');
  });

  it('the wrapped tail of a long echo is not the prompt either', async () => {
    vi.useFakeTimers();
    const { runner, api, push } = setup();
    vi.mocked(api.sendInput).mockImplementation(async () => {
      // The echo wraps onto a second row that ends in `#`.
      setTimeout(() => push('sw-01#show running-config | include desc', 'ription #'), 200);
    });
    const out = (await settled(
      runner.run(call('send_command', { session_id: 's1', command: 'show running-config | include description #' })),
    )) as string;
    expect(out).toContain('no prompt yet');
  });

  it('sends nothing when the user refuses', async () => {
    const { runner, api } = setup();
    vi.mocked(api.approve).mockResolvedValueOnce(false);
    await expect(runner.run(call('send_command', { session_id: 's1', command: 'reload' }))).rejects.toThrow('refused');
    expect(api.sendInput).not.toHaveBeenCalled();
  });

  it('refuses a command with a line break even if it got past the backend', async () => {
    const { runner, api } = setup();
    await expect(runner.run(call('send_command', { session_id: 's1', command: 'show\nreload' }))).rejects.toThrow();
    expect(api.approve).not.toHaveBeenCalled();
    expect(api.sendInput).not.toHaveBeenCalled();
  });

  it('refuses invisible formatting and C1 control characters, so the dialog shows what is sent', async () => {
    const { runner, api } = setup();
    for (const command of ['show clock\u202Edaoler', 'show\u200B run', '\uFEFFshow ver', 'show\u0085run', 'show\u{E0041}']) {
      await expect(runner.run(call('send_command', { session_id: 's1', command }))).rejects.toThrow();
    }
    expect(api.approve).not.toHaveBeenCalled();
    expect(api.sendInput).not.toHaveBeenCalled();
  });

  it('Ctrl+C goes without approval; Enter asks', async () => {
    const { runner, api } = setup();
    await runner.run(call('send_key', { session_id: 's1', key: 'ctrl_c' }));
    expect(api.approve).not.toHaveBeenCalled();
    expect(api.sendInput).toHaveBeenLastCalledWith('s1', '\x03');
    await runner.run(call('send_key', { session_id: 's1', key: 'enter' }));
    expect(api.approve).toHaveBeenCalledTimes(1);
    expect(api.sendInput).toHaveBeenLastCalledWith('s1', '\r');
  });

  it('connect asks, then opens a visible tab from the saved host', async () => {
    const { runner, api } = setup();
    const r = await runner.run(call('connect', { host_id: 'h1' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'connect', target: 'sw-01' }));
    expect(api.openTab).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'sw-01', protocol: 'ssh', hostNodeId: 'h1' }));
    expect(r).toMatchObject({ session_id: 'new-id' });
  });

  it('connect refuses a host it cannot open (IAP)', async () => {
    const { runner, api } = setup();
    await expect(runner.run(call('connect', { host_id: 'h2' }))).rejects.toThrow('cannot be opened');
    expect(api.openTab).not.toHaveBeenCalled();
  });

  it('connect is not attempted when refused', async () => {
    const { runner, api } = setup();
    vi.mocked(api.approve).mockResolvedValueOnce(false);
    await expect(runner.run(call('connect', { host_id: 'h1' }))).rejects.toThrow('refused');
    expect(api.hostConfig).not.toHaveBeenCalled();
  });

  it('connect asks, then opens a local shell the way the New Session menu does', async () => {
    const { runner, api } = setup();
    const r = await runner.run(call('connect', { host_id: 'local:powershell', purpose: 'List the home folder' }));
    expect(api.approve).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'shell', target: 'PowerShell', pane: null, detail: 'powershell', purpose: 'List the home folder' }),
    );
    expect(api.openLocalShell).toHaveBeenCalledWith({ protocol: 'powershell' });
    expect(api.openTab).not.toHaveBeenCalled();
    expect(r).toMatchObject({ session_id: 'shell-id' });
  });

  it('opens WSL by an installed distribution, and Git Bash by the detected path only', async () => {
    const { runner, api } = setup();
    await runner.run(call('connect', { host_id: 'local:wsl:Ubuntu' }));
    expect(api.approve).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'shell', detail: 'wsl Ubuntu' }));
    expect(api.openLocalShell).toHaveBeenLastCalledWith({ protocol: 'wsl', distribution: 'Ubuntu' });
    await runner.run(call('connect', { host_id: 'local:git-bash' }));
    expect(api.openLocalShell).toHaveBeenLastCalledWith({ protocol: 'git-bash', shellPath: 'C:/Program Files/Git/bin/bash.exe' });
  });

  it('refuses a local shell this PC does not have, without asking', async () => {
    const { runner, api } = setup();
    for (const id of ['local:wsl:Debian', 'local:wsl:Ubuntu --exec rm', 'local:pwsh', 'local:wsl', 'local:git-bash:C:/evil.exe']) {
      await expect(runner.run(call('connect', { host_id: id }))).rejects.toThrow('no local shell');
    }
    vi.mocked(api.localShells).mockResolvedValueOnce({ wslDistros: [], gitBashPath: null });
    await expect(runner.run(call('connect', { host_id: 'local:git-bash' }))).rejects.toThrow('no local shell');
    expect(api.approve).not.toHaveBeenCalled();
    expect(api.openLocalShell).not.toHaveBeenCalled();
  });

  it('does not open a local shell when refused', async () => {
    const { runner, api } = setup();
    vi.mocked(api.approve).mockResolvedValueOnce(false);
    await expect(runner.run(call('connect', { host_id: 'local:cmd' }))).rejects.toThrow('refused');
    expect(api.openLocalShell).not.toHaveBeenCalled();
  });

  it('disconnect asks and closes the tab', async () => {
    const { runner, api } = setup();
    await runner.run(call('disconnect', { session_id: 's1' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'disconnect' }));
    expect(api.closeTab).toHaveBeenCalledWith('s1');
  });

  it('focus_tab needs no approval', async () => {
    const { runner, api } = setup();
    await runner.run(call('focus_tab', { session_id: 's1' }));
    expect(api.focusTab).toHaveBeenCalledWith('s1');
    expect(api.approve).not.toHaveBeenCalled();
  });
});

describe('capText', () => {
  it('keeps the end of an over-long text', () => {
    const long = 'x'.repeat(MAX_TEXT_CHARS) + 'END';
    const out = capText(long);
    expect(out.endsWith('END')).toBe(true);
    expect(out.startsWith('[…3 earlier characters omitted]')).toBe(true);
  });
});

describe('cleanPurpose', () => {
  it('drops non-strings, blanks and invisible characters, and caps the length', () => {
    expect(cleanPurpose(5)).toBeUndefined();
    expect(cleanPurpose(' \u200B ')).toBeUndefined();
    expect(cleanPurpose('a\u0007b\u2066c')).toBe('a bc');
    expect([...cleanPurpose('x'.repeat(1000))!]).toHaveLength(300);
  });
});

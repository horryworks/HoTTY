import { describe, it, expect, vi, afterEach } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import { redactSecrets } from './redaction';
import {
  McpToolRunner,
  McpRefusal,
  capText,
  bufferText,
  cleanPurpose,
  MAX_TEXT_CHARS,
  SETTLE_MAX_MS,
  MAX_TRAFFIC_ROWS,
  type McpApi,
  type McpTab,
} from './mcpTools';
import type { HostTreeNode, McpRequest, PingResult, SnmpIfRow } from '../types/appTypes';
import type { PingMonitorEntry } from '../stores/pingMonitorStore';
import { freshTrafficMonitor, type TrafficMonitorEntry } from '../stores/interfaceTrafficStore';
import type { AnyConfig } from '../hooks/useSessionManager';

/** A buffer stand-in: rows of text, a cursor on the last row, markers by row. */
/** `wrapped`: rows that xterm wrapped from the row above. */
function fakeTerm(rows: string[], screenRows = 5, wrapped: number[] = []) {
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
            y < len ? { isWrapped: wrapped.includes(y), translateToString: () => state.rows[y] } : undefined,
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
        entry: {
          protocol: 'ssh', host: '192.0.2.1', port: 22, username: 'alice', password: 'hunter2',
          snmp: { port: 161, version: 'v2c', community: '[SAFE]ro-secret' },
        },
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
    pingMonitors: vi.fn(() => []),
    openPingMonitor: vi.fn(() => 'pm-new'),
    startPingMonitor: vi.fn(async () => null),
    stopPingMonitor: vi.fn(async () => null),
    trafficMonitors: vi.fn(() => []),
    openInterfaceTraffic: vi.fn(() => 'if-new'),
    startInterfaceTraffic: vi.fn(async () => null),
    stopInterfaceTraffic: vi.fn(async () => null),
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
      hosts: [{ host_id: 'h1', name: 'sw-01', folder: 'site-a', protocol: 'ssh', host: '192.0.2.1', port: 22, snmp: true }],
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

  it('answers with the reason when the terminal refuses the text', async () => {
    const { runner, api } = setup();
    const reason = 'not sent: the text has a character that Shift_JIS cannot represent';
    vi.mocked(api.sendInput).mockRejectedValueOnce(reason);
    await expect(runner.run(call('send_command', { session_id: 's1', command: 'echo é' }))).rejects.toBe(reason);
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

  it('refuses blank characters that would push the end of a command out of sight', async () => {
    const { runner, api } = setup();
    for (const blank of ['\u00A0', '\u115F', '\u2003', '\u2028', '\u2800', '\u3000', '\u3164', '\uFFA0']) {
      await expect(
        runner.run(call('send_command', { session_id: 's1', command: `show version${blank}; reload` })),
      ).rejects.toThrow('blank characters');
    }
    expect(api.approve).not.toHaveBeenCalled();
    expect(cleanPurpose('Check\u3164\u2800 the\u3000time')).toBe('Check the time');
  });

  it('connect asks, then opens a visible tab from the saved host', async () => {
    const { runner, api } = setup();
    const r = await runner.run(call('connect', { host_id: 'h1' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'connect', target: 'sw-01' }));
    expect(api.openTab).toHaveBeenCalledWith(expect.objectContaining({ displayName: 'sw-01', protocol: 'ssh', hostNodeId: 'h1' }));
    expect(r).toMatchObject({ session_id: 'new-id' });
  });

  it('connect names the jumpbox it goes through', async () => {
    const { runner, api } = setup();
    const tree = api.hostTree();
    const host = tree.flatMap((n) => [n, ...(n.children ?? [])]).find((n) => n.id === 'h1')!;
    const withJumpbox: HostTreeNode[] = [
      { ...host, entry: { ...host.entry!, jumpboxId: 'jump' } },
      { id: 'jump', type: 'host', name: 'jump-01', entry: { protocol: 'ssh', host: '192.0.2.9', port: 22 } },
    ];
    api.hostTree = () => withJumpbox;
    await runner.run(call('connect', { host_id: 'h1' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ detail: expect.stringMatching(/ via jump-01$/) }));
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

describe('McpToolRunner — Ping Monitor', () => {
  const at = '2026-10-09 14:03:21.000';
  const res = (target: string, status: string, rtt: number | null): PingResult => ({ target, status, rtt, ttl: rtt === null ? null : 64, timestamp: at });
  const entry = (over: Partial<PingMonitorEntry> = {}): PingMonitorEntry => ({
    targets: ['192.0.2.1', 'sw-01.example.com'],
    intervalMs: 5000,
    running: true,
    logging: false,
    latest: new Map([
      ['192.0.2.1', res('192.0.2.1', 'fail', null)],
      ['sw-01.example.com', res('sw-01.example.com', 'dns', null)],
    ]),
    history: new Map([
      ['192.0.2.1', [res('192.0.2.1', 'ok', 10), res('192.0.2.1', 'fail', null)]],
      ['sw-01.example.com', [res('sw-01.example.com', 'dns', null)]],
    ]),
    logFileName: null,
    ...over,
  });

  it('lists each monitor with loss and average over the history', async () => {
    const { api, runner } = setup();
    vi.mocked(api.pingMonitors).mockReturnValue([{ monitorId: 'pm-1', pane: 2, state: entry() }]);
    const r = (await runner.run(call('list_ping_monitors'))) as { ping_monitors: Array<Record<string, unknown> & { targets: Array<Record<string, unknown>> }> };
    const m = r.ping_monitors[0];
    expect(m).toMatchObject({ monitor_id: 'pm-1', pane: 2, running: true, interval_s: 5, recording_csv: false });
    expect(m.targets[0]).toEqual({ target: '192.0.2.1', status: 'fail', rtt_ms: null, ttl: null, last_check: '14:03:21', pings: 2, loss_pct: 50, avg_rtt_ms: 10 });
    // A name that does not resolve was never pinged: no loss reported.
    expect(m.targets[1]).toMatchObject({ status: 'dns', pings: 0, loss_pct: null });
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('opens a new tab and starts it only after approval', async () => {
    const { api, runner } = setup();
    const r = await runner.run(call('start_ping_monitor', { targets: ['192.0.2.1', '198.51.100.20'], interval_s: 10, purpose: 'check the uplink' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'ping',
      pane: null,
      detail: 'Every 10 s\n192.0.2.1\n198.51.100.20',
      purpose: 'check the uplink',
    }));
    expect(api.openPingMonitor).toHaveBeenCalledTimes(1);
    expect(api.startPingMonitor).toHaveBeenCalledWith('pm-new', ['192.0.2.1', '198.51.100.20'], 10000);
    expect(r).toMatchObject({ monitor_id: 'pm-new' });
  });

  it('restarts an existing tab with the new targets', async () => {
    const { api, runner } = setup();
    vi.mocked(api.pingMonitors).mockReturnValue([{ monitorId: 'pm-1', pane: 3, state: entry() }]);
    await runner.run(call('start_ping_monitor', { targets: ['192.0.2.9'], interval_s: 5, monitor_id: 'pm-1' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'ping', pane: 3 }));
    expect(api.openPingMonitor).not.toHaveBeenCalled();
    expect(api.startPingMonitor).toHaveBeenCalledWith('pm-1', ['192.0.2.9'], 5000);
  });

  it('starts nothing in a tab that was closed while the approval was open', async () => {
    const { api, runner } = setup();
    vi.mocked(api.pingMonitors).mockReturnValue([{ monitorId: 'pm-1', pane: 3, state: entry() }]);
    vi.mocked(api.approve).mockImplementation(async () => {
      vi.mocked(api.pingMonitors).mockReturnValue([]);
      return true;
    });
    await expect(runner.run(call('start_ping_monitor', { targets: ['192.0.2.9'], interval_s: 5, monitor_id: 'pm-1' }))).rejects.toThrow(/was closed/);
    expect(api.startPingMonitor).not.toHaveBeenCalled();
  });

  it('starts nothing when the user refuses', async () => {
    const { api, runner } = setup();
    vi.mocked(api.approve).mockResolvedValue(false);
    await expect(runner.run(call('start_ping_monitor', { targets: ['192.0.2.1'], interval_s: 5 }))).rejects.toThrow(McpRefusal);
    expect(api.openPingMonitor).not.toHaveBeenCalled();
    expect(api.startPingMonitor).not.toHaveBeenCalled();
  });

  it('refuses targets that are not host names even if they got past the backend', async () => {
    const { api, runner } = setup();
    for (const targets of [[], ['a;calc'], ['-t'], ['192.0.2.1 x'], [5]]) {
      await expect(runner.run(call('start_ping_monitor', { targets, interval_s: 5 }))).rejects.toThrow(McpRefusal);
    }
    await expect(runner.run(call('start_ping_monitor', { targets: ['192.0.2.1'], interval_s: 3 }))).rejects.toThrow(/interval_s/);
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('says so when the Ping Monitor feature is turned off', async () => {
    const { api, runner } = setup();
    vi.mocked(api.openPingMonitor).mockReturnValue(null);
    await expect(runner.run(call('start_ping_monitor', { targets: ['192.0.2.1'], interval_s: 5 }))).rejects.toThrow(/turned off/);
  });

  it('stops without approval, and refuses an unknown monitor', async () => {
    const { api, runner } = setup();
    vi.mocked(api.pingMonitors).mockReturnValue([{ monitorId: 'pm-1', pane: null, state: entry() }]);
    expect(await runner.run(call('stop_ping_monitor', { monitor_id: 'pm-1' }))).toBe('stopped');
    expect(api.stopPingMonitor).toHaveBeenCalledWith('pm-1');
    expect(api.approve).not.toHaveBeenCalled();
    await expect(runner.run(call('stop_ping_monitor', { monitor_id: 'pm-9' }))).rejects.toThrow(/list_ping_monitors/);
  });
});

describe('McpToolRunner — Interface Traffic', () => {
  const row = (ifIndex: number, name: string, over: Partial<SnmpIfRow> = {}): SnmpIfRow => ({
    ifIndex, name, operStatus: 1, adminStatus: 1, speedMbps: 1000, discontinuity: false, ...over,
  });
  const state = (over: Partial<TrafficMonitorEntry> = {}): TrafficMonitorEntry => ({
    ...freshTrafficMonitor(),
    started: true,
    editing: false,
    hostId: 'h1',
    device: { host: '192.0.2.1', port: 161, version: 'v2c', hostId: 'h1' },
    intervalMs: 10000,
    watcherState: 'running',
    snapshot: {
      paneId: 'if-1', timestamp: '2026-10-09 14:03:21.000', status: 'ok', sysName: 'sw-01', sysUptimeSecs: 3600,
      counterWidth: 'hc', pollMs: 120, intervalMs: 10000,
      interfaces: [
        row(1, 'Gi0/1', { alias: 'uplink', bpsIn: 1e6, bpsOut: 2e6, utilInPct: 0.1, inErrorsDelta: 3 }),
        row(2, 'Gi0/2', { operStatus: 2 }),
      ],
    },
    ...over,
  });

  it('lists each tab with its in-use interfaces and the device, never a login', async () => {
    const { api, runner } = setup();
    vi.mocked(api.trafficMonitors).mockReturnValue([{ monitorId: 'if-1', pane: 2, state: state(), hostName: 'sw-01' }]);
    const r = (await runner.run(call('list_interface_traffic', { in_use_only: true }))) as { interface_traffic: Array<Record<string, unknown> & { interfaces: Array<Record<string, unknown>> }> };
    const m = r.interface_traffic[0];
    expect(m).toMatchObject({
      monitor_id: 'if-1', pane: 2, host_id: 'h1', host_name: 'sw-01', device: '192.0.2.1:161', snmp_version: 'v2c',
      status: 'polling', interval_s: 10, sys_name: 'sw-01', last_poll: '14:03:21', rates_ready: true, interfaces_total: 2,
    });
    expect(m.interfaces).toEqual([expect.objectContaining({ name: 'Gi0/1', description: 'uplink', status: 'up', in_bps: 1e6, out_bps: 2e6, in_errors: 3 })]);
    expect(JSON.stringify(r)).not.toContain('ro-secret');
    expect(api.approve).not.toHaveBeenCalled();
    const all = (await runner.run(call('list_interface_traffic', { in_use_only: false }))) as { interface_traffic: Array<{ interfaces: unknown[] }> };
    expect(all.interface_traffic[0].interfaces).toHaveLength(2);
  });

  it('names the host the rows came from, not the one picked for the next start', async () => {
    const { api, runner } = setup();
    vi.mocked(api.trafficMonitors).mockReturnValue([
      { monitorId: 'if-1', pane: 1, state: state({ hostId: 'h2', started: false, editing: true }), hostName: 'sw-01' },
      // Never watched anything: no rows, so the host tried is named.
      { monitorId: 'if-2', pane: 2, state: state({ hostId: 'h2', device: null, snapshot: null }), hostName: null },
    ]);
    const r = (await runner.run(call('list_interface_traffic', {}))) as { interface_traffic: Array<Record<string, unknown>> };
    expect(r.interface_traffic.map((m) => m.host_id)).toEqual(['h1', 'h2']);
  });

  it('says when the device does not answer, and when a tab was never started', async () => {
    const { api, runner } = setup();
    const stale = state();
    stale.snapshot = { ...stale.snapshot!, staleForMs: 30000, status: 'error', error: 'timeout' };
    vi.mocked(api.trafficMonitors).mockReturnValue([
      { monitorId: 'if-1', pane: null, state: stale, hostName: 'sw-01' },
      { monitorId: 'if-2', pane: 1, state: undefined, hostName: null },
    ]);
    const r = (await runner.run(call('list_interface_traffic', {}))) as { interface_traffic: Array<Record<string, unknown>> };
    expect(r.interface_traffic[0]).toMatchObject({ status: 'no_reply', error: 'timeout' });
    expect(r.interface_traffic[1]).toMatchObject({ status: 'not_started', device: null, interfaces: [] });
  });

  it('calls a tab stopped after a stop, not never started', async () => {
    const { api, runner } = setup();
    vi.mocked(api.trafficMonitors).mockReturnValue([
      { monitorId: 'if-1', pane: 1, state: state({ started: false, watcherState: 'stopped' }), hostName: null },
    ]);
    const r = (await runner.run(call('list_interface_traffic', {}))) as { interface_traffic: Array<Record<string, unknown>> };
    expect(r.interface_traffic[0]).toMatchObject({ status: 'stopped' });
  });

  it('caps the interfaces of a big chassis', async () => {
    const { api, runner } = setup();
    const big = state();
    big.snapshot = { ...big.snapshot!, interfaces: Array.from({ length: MAX_TRAFFIC_ROWS + 5 }, (_, i) => row(i + 1, `Te1/${i}`)) };
    vi.mocked(api.trafficMonitors).mockReturnValue([{ monitorId: 'if-1', pane: 1, state: big, hostName: null }]);
    const r = (await runner.run(call('list_interface_traffic', {}))) as { interface_traffic: Array<{ interfaces: unknown[]; interfaces_omitted: number }> };
    expect(r.interface_traffic[0].interfaces).toHaveLength(MAX_TRAFFIC_ROWS);
    expect(r.interface_traffic[0].interfaces_omitted).toBe(5);
  });

  it('opens a tab and starts it on the host only after approval', async () => {
    const { api, runner } = setup();
    const r = await runner.run(call('start_interface_traffic', { host_id: 'h1', interval_s: 30, purpose: 'check the uplink' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({
      kind: 'traffic', target: 'sw-01', pane: null, detail: 'SNMP 192.0.2.1:161\nEvery 30 s', purpose: 'check the uplink',
    }));
    expect(JSON.stringify(vi.mocked(api.approve).mock.calls)).not.toContain('ro-secret');
    expect(api.openInterfaceTraffic).toHaveBeenCalledTimes(1);
    expect(api.startInterfaceTraffic).toHaveBeenCalledWith('if-new', 'h1', 30000);
    expect(r).toMatchObject({ monitor_id: 'if-new' });
  });

  it('restarts an existing tab on another host', async () => {
    const { api, runner } = setup();
    vi.mocked(api.trafficMonitors).mockReturnValue([{ monitorId: 'if-1', pane: 3, state: state(), hostName: null }]);
    await runner.run(call('start_interface_traffic', { host_id: 'h1', monitor_id: 'if-1' }));
    expect(api.approve).toHaveBeenCalledWith(expect.objectContaining({ kind: 'traffic', pane: 3 }));
    expect(api.openInterfaceTraffic).not.toHaveBeenCalled();
    expect(api.startInterfaceTraffic).toHaveBeenCalledWith('if-1', 'h1', 10000);
  });

  it('starts nothing in a tab that was closed while the approval was open', async () => {
    const { api, runner } = setup();
    vi.mocked(api.trafficMonitors).mockReturnValue([{ monitorId: 'if-1', pane: 3, state: state(), hostName: null }]);
    vi.mocked(api.approve).mockImplementation(async () => {
      vi.mocked(api.trafficMonitors).mockReturnValue([]);
      return true;
    });
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1', monitor_id: 'if-1' }))).rejects.toThrow(/was closed/);
    expect(api.startInterfaceTraffic).not.toHaveBeenCalled();
  });

  it('counts a host whose SNMP credential set was deleted as having no SNMP', async () => {
    const { api, runner } = setup();
    const h1 = HOSTS.flatMap((n) => [n, ...(n.children ?? [])]).find((n) => n.id === 'h1')!;
    // What deleting the set leaves: the port, and no login.
    api.hostTree = () => [{ ...h1, entry: { ...h1.entry!, snmp: { port: 161, credentialId: undefined } } }];
    const r = (await runner.run(call('list_hosts'))) as { hosts: Array<{ host_id: string; snmp: boolean }> };
    expect(r.hosts).toEqual([expect.objectContaining({ host_id: 'h1', snmp: false })]);
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1' }))).rejects.toThrow(/no SNMP settings/);
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('refuses a host without SNMP settings, an unknown host or tab, before asking', async () => {
    const { api, runner } = setup();
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h2' }))).rejects.toThrow(/no SNMP settings/);
    await expect(runner.run(call('start_interface_traffic', { host_id: 'nope' }))).rejects.toThrow(/list_hosts/);
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1', monitor_id: 'if-9' }))).rejects.toThrow(/list_interface_traffic/);
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1', interval_s: 1 }))).rejects.toThrow(/5, 10, 30, 60/);
    expect(api.approve).not.toHaveBeenCalled();
  });

  it('starts nothing when the user refuses', async () => {
    const { api, runner } = setup();
    vi.mocked(api.approve).mockResolvedValue(false);
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1' }))).rejects.toThrow(McpRefusal);
    expect(api.openInterfaceTraffic).not.toHaveBeenCalled();
    expect(api.startInterfaceTraffic).not.toHaveBeenCalled();
  });

  it('reports a start that failed, and a feature turned off', async () => {
    const { api, runner } = setup();
    vi.mocked(api.startInterfaceTraffic).mockResolvedValueOnce('the saved SNMP login could not be decrypted');
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1' }))).rejects.toThrow(/could not be decrypted/);
    vi.mocked(api.openInterfaceTraffic).mockReturnValueOnce(null);
    await expect(runner.run(call('start_interface_traffic', { host_id: 'h1' }))).rejects.toThrow(/turned off/);
  });

  it('stops without asking, and says when it was not running', async () => {
    const { api, runner } = setup();
    vi.mocked(api.trafficMonitors).mockReturnValue([
      { monitorId: 'if-1', pane: 1, state: state(), hostName: null },
      { monitorId: 'if-2', pane: 2, state: state({ started: false }), hostName: null },
    ]);
    expect(await runner.run(call('stop_interface_traffic', { monitor_id: 'if-1' }))).toBe('stopped');
    expect(await runner.run(call('stop_interface_traffic', { monitor_id: 'if-2' }))).toBe('already stopped');
    expect(api.stopInterfaceTraffic).toHaveBeenCalledTimes(1);
    expect(api.approve).not.toHaveBeenCalled();
    await expect(runner.run(call('stop_interface_traffic', { monitor_id: 'if-9' }))).rejects.toThrow(/list_interface_traffic/);
  });
});

describe('bufferText on a wrapped line', () => {
  // A read that starts in the middle of a wrapped line used to return its tail
  // alone: no keyword left, so the secret in it was not masked.
  it('starts from the first row of the line, so the secret is still recognised', () => {
    const { term } = fakeTerm(['hostname sw-01', 'enable password abcdefgh', 'ijklmnopqrstuvwx', 'end'], 5, [2]);
    const text = bufferText(term, 2, 3);
    expect(text).toBe('enable password abcdefghijklmnopqrstuvwx\nend');
    expect(redactSecrets(text)).not.toContain('ijklmnop');
  });

  it('leaves out a line whose start is no longer in the buffer, and says so', () => {
    const { term } = fakeTerm(['ijklmnopqrstuvwx', 'yz', 'end'], 5, [0, 1]);
    const text = bufferText(term, 0, 2);
    expect(text).not.toContain('ijklmnop');
    expect(text).toMatch(/scrolled out of the buffer.*\nend$/);
  });
});

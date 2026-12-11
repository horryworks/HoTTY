/**
 * The work behind each MCP tool (ADR-028). The backend validates the call and
 * routes it to the window that owns the tab; this module answers it.
 *
 * Everything the app is reached through is passed in as `McpApi`, so the
 * rules here — what is redacted, what needs approval, what is refused — can be
 * tested without a window.
 */
import type { IMarker, Terminal } from '@xterm/xterm';
import type { HostTreeNode, LocalShellChoice, McpRequest, ProtocolId, SessionRecordStatus } from '../types/appTypes';
import type { AnyConfig } from '../hooks/useSessionManager';
import { redactSecrets } from './redaction';
import { classifyCommandSafety } from './commandSafety';
import { localShellName } from './localShellPayload';

/**
 * Characters a command sent through MCP may not contain: controls (C0 and C1,
 * so the command stays one line) and invisible formatting characters such as
 * zero-width spaces and bidi overrides, which could make the approval dialog
 * show text that reads differently from what is sent. Mirrors
 * `validate_command` in the backend.
 */
const UNSAFE_COMMAND_CHARS = /[\p{Cc}\p{Cf}]/u;

/** Longest `purpose` shown. Mirrors `MAX_PURPOSE_CHARS` in the backend. */
const MAX_PURPOSE_CHARS = 300;

/**
 * The caller's `purpose` as one display line: controls and invisible
 * formatting characters dropped, whitespace collapsed, length capped. The
 * backend already did this; repeated because the text lands in the approval
 * dialog next to the command.
 */
export function cleanPurpose(v: unknown): string | undefined {
  if (typeof v !== 'string') return undefined;
  const out = v
    .replace(/[\p{Cf}]/gu, '')
    .split(/[\s\p{Cc}]+/u)
    .filter(Boolean)
    .join(' ');
  return [...out].slice(0, MAX_PURPOSE_CHARS).join('') || undefined;
}

/** Largest text returned for one call. The backend refuses anything above 2 MB. */
export const MAX_TEXT_CHARS = 256 * 1024;
/** How long an approval waits before it counts as refused. */
export const APPROVAL_TIMEOUT_MS = 120_000;
/** Lines `read_new_output` returns the first time it sees a tab. */
const FIRST_READ_LINES = 100;
/** `send_command` returns once the tab has printed nothing for this long. */
const SETTLE_QUIET_MS = 600;
/** Longest `send_command` waits for output after sending (well inside the backend's limit). */
export const SETTLE_MAX_MS = 5_000;
const SETTLE_POLL_MS = 100;
/** Log files `list_logs` returns. */
const MAX_LOG_FILES = 100;

export interface McpTab {
  sessionId: string;
  name: string;
  /** Pane number shown in the corner badge; null when the tab is hidden. */
  pane: number | null;
  protocol: ProtocolId;
  host: string;
  status: SessionRecordStatus;
}

/** What the approval dialog shows. */
export interface McpApproval {
  /** `shell` opens a local shell on this PC; `connect` opens a saved host. */
  kind: 'command' | 'key' | 'connect' | 'shell' | 'disconnect';
  /** Tab, host or shell name the action goes to. */
  target: string;
  pane: number | null;
  /** The command, key, `protocol host`, or the shell (with its WSL distribution or bash path). */
  detail: string;
  /** Classifier opinion on a command, for reference only. */
  verdict?: { safe: boolean; reason: string };
  /** Last non-empty screen line — shows whether the tab waits for a password. */
  lastLine?: string;
  /** The app asking, as it named itself. */
  client?: string;
  /** Why the app says it is doing this — its own words, not checked. */
  purpose?: string;
  /** The MCP call this approval belongs to; its cancel drops the approval. */
  requestId?: number;
}

export interface McpLogFile {
  name: string;
  path: string;
  mtime: number;
  size: number;
}

export interface McpApi {
  listTabs(): McpTab[];
  terminal(sessionId: string): Terminal | undefined;
  hostTree(): HostTreeNode[];
  logging(): { enabled: boolean; path: string };
  classifierLists(): { whitelist: string[]; blacklist: string[] };
  listLogFiles(folder: string): Promise<{ files?: McpLogFile[]; error?: string }>;
  readLogFile(path: string): Promise<{ content?: string; error?: string }>;
  focusTab(sessionId: string): void;
  sendInput(sessionId: string, data: string): Promise<void>;
  closeTab(sessionId: string): Promise<void>;
  /** Build a ready config for a saved host; null when it cannot be opened this way. */
  hostConfig(node: HostTreeNode): Promise<{ protocol: ProtocolId; config: AnyConfig } | null>;
  /** Open a visible tab; returns its session id. */
  openTab(req: { displayName: string; protocol: ProtocolId; config: AnyConfig; hostNodeId: string }): string;
  /** The local shells installed on this PC (none on a failed check). */
  localShells(): Promise<{ wslDistros: string[]; gitBashPath: string | null }>;
  /** Open a local shell in a visible tab, as the New Session menu does; returns its session id. */
  openLocalShell(choice: LocalShellChoice): string;
  /** Ask the user. Resolves false on refusal or timeout. */
  approve(a: McpApproval): Promise<boolean>;
}

/** Bytes each `send_key` name sends. */
export const KEY_BYTES: Record<string, string> = {
  ctrl_c: '\x03',
  enter: '\r',
  space: ' ',
  q: 'q',
  tab: '\t',
  esc: '\x1b',
};

export class McpRefusal extends Error {}

const str = (args: Record<string, unknown>, k: string): string => {
  const v = args[k];
  if (typeof v !== 'string') throw new McpRefusal(`missing \`${k}\``);
  return v;
};
const num = (args: Record<string, unknown>, k: string, dflt: number): number => {
  const v = args[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : dflt;
};

/** Keep the end of an over-long text and say so. */
export function capText(text: string): string {
  if (text.length <= MAX_TEXT_CHARS) return text;
  return `[…${text.length - MAX_TEXT_CHARS} earlier characters omitted]\n${text.slice(-MAX_TEXT_CHARS)}`;
}

/**
 * Buffer rows [from, to] as text. A row xterm wrapped onto the next joins it
 * without a newline, so long lines come back whole.
 */
export function bufferText(term: Terminal, from: number, to: number): string {
  const buf = term.buffer.active;
  const out: string[] = [];
  for (let y = Math.max(0, from); y <= to && y < buf.length; y++) {
    const line = buf.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && out.length > 0) out[out.length - 1] += text;
    else out.push(text);
  }
  return out.join('\n');
}

/** Index of the last row worth returning (trailing blank screen rows dropped). */
function lastContentRow(term: Terminal): number {
  const buf = term.buffer.active;
  const cursorRow = buf.baseY + buf.cursorY;
  let y = buf.baseY + term.rows - 1;
  while (y > cursorRow && !(buf.getLine(y)?.translateToString(true).trim())) y--;
  return y;
}

/** Changes whenever the tab prints, scrolls, or moves the cursor. */
function screenState(term: Terminal): string {
  const buf = term.buffer.active;
  const row = buf.baseY + buf.cursorY;
  return `${buf.length}:${row}:${buf.cursorX}:${buf.getLine(row)?.translateToString(true) ?? ''}`;
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Characters a shell or device prompt usually ends with. */
const PROMPT_END = /[>#$%\]]$/;

/**
 * Whether the line under the cursor looks like a prompt: the one shown before
 * the command, or any line ending like one. Output that only pauses (ping,
 * a slow device) ends some other way, so a pause alone is not "done". The
 * echo of the command itself is never the prompt, even when the command ends
 * in a prompt character (`show run | include #`).
 */
function promptIsBack(term: Terminal, promptBefore: string, cmd: string): boolean {
  const line = lastLine(term);
  if (line === promptBefore) return true;
  // The echo is the old prompt followed by the command; a long one wraps, and
  // its last row is then only the tail of it.
  const sent = cmd.trim();
  if (sent && (line.endsWith(sent) || `${promptBefore}${sent}`.endsWith(line))) return false;
  return PROMPT_END.test(line);
}

/**
 * Wait until the tab has been quiet for SETTLE_QUIET_MS after it first
 * changes with a prompt on its last line, or SETTLE_MAX_MS in all. True when
 * the command looks finished.
 */
async function waitForSettle(term: Terminal, promptBefore: string, cmd: string): Promise<boolean> {
  const start = Date.now();
  let last = screenState(term);
  let changedAt: number | null = null;
  while (Date.now() - start < SETTLE_MAX_MS) {
    await sleep(SETTLE_POLL_MS);
    const now = screenState(term);
    if (now !== last) {
      last = now;
      changedAt = Date.now();
    } else if (
      changedAt !== null &&
      Date.now() - changedAt >= SETTLE_QUIET_MS &&
      promptIsBack(term, promptBefore, cmd)
    ) {
      return true;
    }
  }
  return false;
}

function lastLine(term: Terminal): string {
  const buf = term.buffer.active;
  for (let y = buf.baseY + buf.cursorY; y >= 0 && y > buf.baseY + buf.cursorY - 50; y--) {
    const t = buf.getLine(y)?.translateToString(true).trim();
    if (t) return t;
  }
  return '';
}

/** Path of folder names above `id`, joined with " / ". */
function folderOf(nodes: HostTreeNode[], id: string, path: string[] = []): string | null {
  for (const n of nodes) {
    if (n.id === id) return path.join(' / ');
    if (n.children) {
      const r = folderOf(n.children, id, [...path, n.name]);
      if (r !== null) return r;
    }
  }
  return null;
}

function hostsOf(nodes: HostTreeNode[]): HostTreeNode[] {
  const out: HostTreeNode[] = [];
  const walk = (ns: HostTreeNode[]) => {
    for (const n of ns) {
      if (n.type === 'host' && n.entry) out.push(n);
      if (n.children) walk(n.children);
    }
  };
  walk(nodes);
  return out;
}

/**
 * Prefix of the `host_id` a local shell has in `list_hosts`. Saved hosts have
 * UUIDs (an imported tree gets new ones), so the two never collide.
 */
export const LOCAL_SHELL_PREFIX = 'local:';

interface LocalShell {
  id: string;
  name: string;
  choice: LocalShellChoice;
}

/**
 * The local shells MCP may open: the ones the New Session menu offers, no
 * more. Ids are fixed strings and installed distribution names, so nothing an
 * app sends reaches the command line; the Git Bash path is the detected one.
 */
function localShellsOf(found: { wslDistros: string[]; gitBashPath: string | null }): LocalShell[] {
  const choices: LocalShellChoice[] = [
    { protocol: 'powershell' },
    { protocol: 'cmd' },
    ...found.wslDistros.map((d): LocalShellChoice => ({ protocol: 'wsl', distribution: d })),
    ...(found.gitBashPath ? [{ protocol: 'git-bash' as const, shellPath: found.gitBashPath }] : []),
  ];
  return choices.map((choice) => ({
    id: `${LOCAL_SHELL_PREFIX}${choice.protocol}${choice.protocol === 'wsl' ? `:${choice.distribution}` : ''}`,
    name: localShellName(choice),
    choice,
  }));
}

/** What the approval dialog shows under the shell's name. */
function shellDetail(choice: LocalShellChoice): string {
  switch (choice.protocol) {
    case 'wsl':
      return `wsl ${choice.distribution}`;
    case 'git-bash':
      return `git-bash ${choice.shellPath}`;
    default:
      return choice.protocol;
  }
}

/** Answers MCP calls for one window. Holds the read position per tab. */
export class McpToolRunner {
  private readonly marks = new Map<string, IMarker>();

  private readonly api: McpApi;
  constructor(api: McpApi) {
    this.api = api;
  }

  /** Forget a closed tab's read position. */
  dropSession(sessionId: string): void {
    this.marks.get(sessionId)?.dispose();
    this.marks.delete(sessionId);
  }

  private tab(sessionId: string): McpTab {
    const t = this.api.listTabs().find((x) => x.sessionId === sessionId);
    if (!t) throw new McpRefusal(`no tab with session_id \`${sessionId}\`; call list_sessions`);
    return t;
  }

  private term(sessionId: string): Terminal {
    const term = this.api.terminal(sessionId);
    if (!term) throw new McpRefusal(`no tab with session_id \`${sessionId}\`; call list_sessions`);
    return term;
  }

  /** Remember the cursor row as the start of the next `read_new_output`. */
  private markCursor(sessionId: string, term: Terminal): void {
    this.marks.get(sessionId)?.dispose();
    const m = term.registerMarker(0);
    if (m) this.marks.set(sessionId, m);
    else this.marks.delete(sessionId);
  }

  /** Everything since the last read of this tab, then move the read position. */
  private readNew(id: string, term: Terminal): string {
    const end = lastContentRow(term);
    const mark = this.marks.get(id);
    let note = '';
    let from: number;
    if (!mark) {
      from = end - FIRST_READ_LINES + 1;
      note = `[first read of this tab: the last ${FIRST_READ_LINES} lines]\n`;
    } else if (mark.isDisposed || mark.line < 0) {
      from = 0;
      note = '[some output scrolled out of the buffer before this read]\n';
    } else {
      from = mark.line;
    }
    const text = bufferText(term, from, end);
    this.markCursor(id, term);
    return capText(note + redactSecrets(text));
  }

  private async ask(req: McpRequest, a: Omit<McpApproval, 'client' | 'purpose'>): Promise<void> {
    const approval: McpApproval = { ...a, client: req.client ?? undefined, requestId: req.requestId };
    const purpose = cleanPurpose(req.args.purpose);
    if (purpose) approval.purpose = purpose;
    if (!(await this.api.approve(approval))) {
      throw new McpRefusal('the user refused this in HoTTY; do not send it again unless the user asks');
    }
  }

  async run(req: McpRequest): Promise<unknown> {
    const a = req.args;
    switch (req.tool) {
      case 'list_sessions':
        return {
          sessions: this.api.listTabs().map((t) => ({
            session_id: t.sessionId,
            name: t.name,
            pane: t.pane,
            protocol: t.protocol,
            host: t.host,
            status: t.status,
          })),
          loggingEnabled: this.api.logging().enabled,
        };

      case 'read_screen': {
        const id = str(a, 'session_id');
        const term = this.term(id);
        const end = lastContentRow(term);
        const lines = Math.min(Math.max(num(a, 'lines', 100), 1), 2000);
        const text = bufferText(term, end - lines + 1, end);
        this.markCursor(id, term);
        return capText(redactSecrets(text));
      }

      case 'read_new_output': {
        const id = str(a, 'session_id');
        return this.readNew(id, this.term(id));
      }

      case 'list_hosts': {
        const q = (typeof a.query === 'string' ? a.query : '').toLowerCase();
        const tree = this.api.hostTree();
        const shells = localShellsOf(await this.api.localShells());
        return {
          hosts: hostsOf(tree)
            .filter((n) => !q || n.name.toLowerCase().includes(q) || n.entry!.host.toLowerCase().includes(q))
            .map((n) => ({
              host_id: n.id,
              name: n.name,
              folder: folderOf(tree, n.id) ?? '',
              protocol: n.entry!.protocol,
              host: n.entry!.host,
              port: n.entry!.port,
            })),
          local_shells: shells
            .filter((s) => !q || s.name.toLowerCase().includes(q) || s.choice.protocol.includes(q))
            .map((s) => ({ host_id: s.id, name: s.name, protocol: s.choice.protocol })),
        };
      }

      case 'list_logs': {
        const { path } = this.api.logging();
        if (!path) throw new McpRefusal('no log folder is set in HoTTY (Settings → General)');
        const r = await this.api.listLogFiles(path);
        if (r.error || !r.files) throw new McpRefusal(r.error ?? 'could not list the log folder');
        return {
          folder: path,
          files: [...r.files]
            .sort((x, y) => y.mtime - x.mtime)
            .slice(0, MAX_LOG_FILES)
            .map((f) => ({ path: f.path, name: f.name, size: f.size, modified: new Date(f.mtime).toISOString() })),
        };
      }

      case 'read_log': {
        // Only a file list_logs would return: the backend allows every folder
        // the user ever approved for logs, which is wider than the MCP needs.
        const requested = str(a, 'path');
        const { path: folder } = this.api.logging();
        const listed = folder ? await this.api.listLogFiles(folder) : {};
        if (!listed.files?.some((f) => f.path === requested)) {
          throw new McpRefusal('use a path returned by list_logs');
        }
        const r = await this.api.readLogFile(requested);
        if (r.error || r.content === undefined) throw new McpRefusal(r.error ?? 'could not read the file');
        const tail = Math.min(Math.max(num(a, 'tail_lines', 200), 1), 5000);
        const lines = r.content.split(/\r?\n/);
        return capText(redactSecrets(lines.slice(-tail).join('\n')));
      }

      case 'focus_tab': {
        const id = str(a, 'session_id');
        this.tab(id);
        this.api.focusTab(id);
        return 'ok';
      }

      case 'send_command': {
        const id = str(a, 'session_id');
        const cmd = str(a, 'command');
        // The backend already refused these; checked again because this is
        // the last stop before a device.
        if (!cmd.trim() || UNSAFE_COMMAND_CHARS.test(cmd)) {
          throw new McpRefusal('command must be one line; send each line with its own send_command');
        }
        const t = this.tab(id);
        const term = this.term(id);
        const v = classifyCommandSafety(cmd, this.api.classifierLists());
        await this.ask(req, {
          kind: 'command',
          target: t.name,
          pane: t.pane,
          detail: cmd,
          verdict: { safe: v.safe, reason: v.reason },
          lastLine: redactSecrets(lastLine(term)),
        });
        const promptBefore = lastLine(term);
        this.markCursor(id, term);
        await this.api.sendInput(id, `${cmd}\r`);
        // Give the answer back with the call, so a model does not read
        // before the device has replied and conclude there was no output.
        const settled = await waitForSettle(term, promptBefore, cmd);
        const out = this.readNew(id, term);
        return settled
          ? out
          : `${out}\n[no prompt yet after ${SETTLE_MAX_MS / 1000} s: still running or waiting for input; call read_new_output for the rest]`;
      }

      case 'send_key': {
        const id = str(a, 'session_id');
        const key = str(a, 'key');
        const bytes = KEY_BYTES[key];
        if (bytes === undefined) throw new McpRefusal(`unknown key \`${key}\``);
        const t = this.tab(id);
        const term = this.term(id);
        if (key !== 'ctrl_c') {
          await this.ask(req, {
            kind: 'key',
            target: t.name,
            pane: t.pane,
            detail: key,
            lastLine: redactSecrets(lastLine(term)),
          });
        }
        await this.api.sendInput(id, bytes);
        return 'sent';
      }

      case 'connect': {
        const hostId = str(a, 'host_id');
        if (hostId.startsWith(LOCAL_SHELL_PREFIX)) {
          const shell = localShellsOf(await this.api.localShells()).find((s) => s.id === hostId);
          if (!shell) throw new McpRefusal(`no local shell \`${hostId}\` on this PC; call list_hosts`);
          await this.ask(req, { kind: 'shell', target: shell.name, pane: null, detail: shellDetail(shell.choice) });
          const sessionId = this.api.openLocalShell(shell.choice);
          return { session_id: sessionId, note: 'starting; call read_screen in a moment' };
        }
        const node = hostsOf(this.api.hostTree()).find((n) => n.id === hostId);
        if (!node) throw new McpRefusal(`no host with host_id \`${hostId}\`; call list_hosts`);
        await this.ask(req, {
          kind: 'connect',
          target: node.name,
          pane: null,
          detail: `${node.entry!.protocol} ${node.entry!.host}:${node.entry!.port}`,
        });
        const built = await this.api.hostConfig(node);
        if (!built) {
          throw new McpRefusal('this host cannot be opened from here (GCP IAP, or its saved login is unreadable); open it in HoTTY');
        }
        const sessionId = this.api.openTab({
          displayName: node.name,
          protocol: built.protocol,
          config: built.config,
          hostNodeId: node.id,
        });
        return { session_id: sessionId, note: 'connecting; call read_screen in a moment' };
      }

      case 'disconnect': {
        const id = str(a, 'session_id');
        const t = this.tab(id);
        await this.ask(req, { kind: 'disconnect', target: t.name, pane: t.pane, detail: `${t.protocol} ${t.host}` });
        await this.api.closeTab(id);
        this.dropSession(id);
        return 'closed';
      }

      default:
        throw new McpRefusal(`unknown tool \`${String(req.tool)}\``);
    }
  }
}

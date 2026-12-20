/**
 * Answers the MCP calls the backend routes to this window (ADR-028), and keeps
 * the approval queue the dialog shows.
 *
 * `getApi` must be stable; App passes a delegate that reads its latest
 * handlers, the same shape as its other late-bound callbacks.
 */
import { useEffect, useState } from 'react';
import { tauriService } from '../services/tauriService';
import { useSettingsStore } from '../stores/settingsStore';
import { IS_TAURI } from '../utils/windowLabel';
import { APPROVAL_TIMEOUT_MS, McpRefusal, McpToolRunner, type McpApi, type McpApproval } from '../utils/mcpTools';

export type McpAppApi = Omit<McpApi, 'approve'>;

interface QueuedApproval {
  id: number;
  approval: McpApproval;
}

/** Approval requests waiting for the user, resolved by id. */
export class ApprovalBook {
  private next = 0;
  private resolvers = new Map<
    number,
    { resolve: (ok: boolean) => void; timer: ReturnType<typeof setTimeout>; requestId?: number }
  >();
  private readonly onChange: (fn: (q: QueuedApproval[]) => QueuedApproval[]) => void;
  constructor(onChange: (fn: (q: QueuedApproval[]) => QueuedApproval[]) => void) {
    this.onChange = onChange;
  }

  ask(approval: McpApproval): Promise<boolean> {
    const id = ++this.next;
    return new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => this.answer(id, false), APPROVAL_TIMEOUT_MS);
      this.resolvers.set(id, { resolve, timer, requestId: approval.requestId });
      this.onChange((q) => [...q, { id, approval }]);
    });
  }

  answer(id: number, ok: boolean): void {
    const r = this.resolvers.get(id);
    if (!r) return;
    clearTimeout(r.timer);
    this.resolvers.delete(id);
    this.onChange((q) => q.filter((x) => x.id !== id));
    r.resolve(ok);
  }

  /** Refuse every approval of an MCP call the backend has given up on. */
  cancelRequest(requestId: number): void {
    for (const [id, r] of [...this.resolvers]) {
      if (r.requestId === requestId) this.answer(id, false);
    }
  }

  refuseAll(): void {
    for (const id of [...this.resolvers.keys()]) this.answer(id, false);
  }
}

export interface UseMcpBridgeReturn {
  /** The approval to show now, if any. */
  approval: McpApproval | null;
  /** Its id. Key the dialog by it, so each request gets a fresh one. */
  approvalId: number | null;
  /**
   * Answer the request with this id. Bound to the id the dialog was shown for,
   * so a click that lands after the queue moved on can never answer the next
   * request (it is a no-op once that id is gone).
   */
  answerApproval: (id: number, ok: boolean) => void;
  /** Connected MCP clients (for the dock mark). */
  clientCount: number;
  /** Forget a closed tab's read position. */
  dropSession: (sessionId: string) => void;
}

export function useMcpBridge(getApi: () => McpAppApi): UseMcpBridgeReturn {
  const enabled = useSettingsStore((s) => s.mcpEnabled);
  const [clientCount, setClientCount] = useState(0);
  const [queue, setQueue] = useState<QueuedApproval[]>([]);
  const [book] = useState(() => new ApprovalBook(setQueue));
  const [runner] = useState(
    () =>
      new McpToolRunner({
        listTabs: () => getApi().listTabs(),
        terminal: (id) => getApi().terminal(id),
        hostTree: () => getApi().hostTree(),
        logging: () => getApi().logging(),
        classifierLists: () => getApi().classifierLists(),
        listLogFiles: (f) => getApi().listLogFiles(f),
        readLogFile: (p) => getApi().readLogFile(p),
        focusTab: (id) => getApi().focusTab(id),
        sendInput: (id, d) => getApi().sendInput(id, d),
        closeTab: (id) => getApi().closeTab(id),
        hostConfig: (n) => getApi().hostConfig(n),
        openTab: (r) => getApi().openTab(r),
        localShells: () => getApi().localShells(),
        openLocalShell: (c) => getApi().openLocalShell(c),
        pingMonitors: () => getApi().pingMonitors(),
        openPingMonitor: () => getApi().openPingMonitor(),
        startPingMonitor: (id, t, ms) => getApi().startPingMonitor(id, t, ms),
        stopPingMonitor: (id) => getApi().stopPingMonitor(id),
        trafficMonitors: () => getApi().trafficMonitors(),
        openInterfaceTraffic: () => getApi().openInterfaceTraffic(),
        startInterfaceTraffic: (id, host, ms) => getApi().startInterfaceTraffic(id, host, ms),
        stopInterfaceTraffic: (id) => getApi().stopInterfaceTraffic(id),
        approve: (a) => book.ask(a),
      }),
  );

  // The backend serves the pipe only while the shared setting is on. Every
  // window reports it; repeats are no-ops there.
  useEffect(() => {
    if (!IS_TAURI) return;
    tauriService.mcpSetEnabled(enabled).catch(() => {});
    if (!enabled) book.refuseAll();
  }, [enabled, book]);

  useEffect(() => {
    if (!IS_TAURI) return;
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    const track = (p: Promise<() => void>) => {
      p.then((fn) => (cancelled ? fn() : unlisteners.push(fn))).catch(() => {});
    };

    track(
      tauriService.onMcpRequest((req) => {
        if (!useSettingsStore.getState().mcpEnabled) {
          void tauriService.mcpReply(req.requestId, { error: 'MCP control is turned off in HoTTY' });
          return;
        }
        tauriService.logDebug('info', 'MCP', `call ${req.tool}`).catch(() => {});
        runner.run(req).then(
          (result) => tauriService.mcpReply(req.requestId, { result }),
          (e: unknown) => {
            const msg = e instanceof McpRefusal || e instanceof Error ? e.message : String(e);
            return tauriService.mcpReply(req.requestId, { error: msg });
          },
        ).catch(() => {
          /* the backend already gave up on this id */
        });
      }),
    );
    // Its client hung up or it timed out: nobody waits for the answer, so an
    // Allow pressed now must not still send the command.
    track(tauriService.onMcpRequestCancelled((requestId) => book.cancelRequest(requestId)));
    track(tauriService.onMcpClients((n) => setClientCount(n)));
    tauriService.mcpClientCount().then((n) => { if (!cancelled) setClientCount(n); }).catch(() => {});

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, [runner, book]);

  useEffect(() => () => book.refuseAll(), [book]);

  return {
    approval: queue[0]?.approval ?? null,
    approvalId: queue[0]?.id ?? null,
    answerApproval: (id: number, ok: boolean) => book.answer(id, ok),
    clientCount,
    dropSession: (id: string) => runner.dropSession(id),
  };
}

/**
 * Starting, stopping and changing a Ping Monitor tab: the backend call plus
 * the matching change in `pingMonitorStore`. The pane's buttons and the MCP
 * tools both go through here, so they cannot drift apart.
 *
 * Each function returns an error text for the pane to show, or null.
 */
import { tauriService } from '../services/tauriService';
import { usePingMonitorStore, freshPingMonitor, type PingMonitorEntry } from '../stores/pingMonitorStore';

const entry = (paneId: string): PingMonitorEntry =>
  usePingMonitorStore.getState().monitors.get(paneId) ?? freshPingMonitor();

const patch = (paneId: string, change: Partial<PingMonitorEntry>) =>
  usePingMonitorStore.getState().patch(paneId, change);

export interface StartResult {
  /** Started (with or without the CSV). */
  ok: boolean;
  /** What to tell the user, if anything. */
  error: string | null;
  /** Recording was wanted, but the log folder was not approved. */
  loggingDenied: boolean;
}

/**
 * Start (or restart) the tab's monitor with these targets and interval.
 * Recording follows the tab's own setting: the backend writes the CSV only
 * into a folder the user approved through a native dialog, so that is
 * confirmed first — an approved folder returns at once without a prompt.
 */
export async function startPingMonitor(
  paneId: string,
  targets: string[],
  intervalMs: number,
  loggingPath: string,
): Promise<StartResult> {
  let approved = false;
  let loggingDenied = false;
  if (entry(paneId).logging && loggingPath) {
    try {
      approved = await tauriService.confirmLogDir(loggingPath);
    } catch {
      approved = false;
    }
    if (!approved) {
      loggingDenied = true;
      patch(paneId, { logging: false });
    }
  }
  patch(paneId, { targets, intervalMs, logFileName: null });
  try {
    await tauriService.pingMonitorStart(paneId, targets, intervalMs, approved, approved ? loggingPath : '');
    patch(paneId, { running: true });
    return { ok: true, error: null, loggingDenied };
  } catch (e) {
    return { ok: false, error: String(e), loggingDenied };
  }
}

export async function stopPingMonitor(paneId: string): Promise<string | null> {
  try {
    await tauriService.pingMonitorStop(paneId);
    patch(paneId, { running: false });
    return null;
  } catch (e) {
    return String(e);
  }
}

/** A new target list, taken at once — a running monitor picks it up next round. */
export async function setPingTargets(paneId: string, targets: string[]): Promise<string | null> {
  patch(paneId, { targets });
  if (!entry(paneId).running) return null;
  if (targets.length === 0) return stopPingMonitor(paneId);
  try {
    await tauriService.pingMonitorUpdateTargets(paneId, targets);
    return null;
  } catch (e) {
    return String(e);
  }
}

export async function setPingInterval(paneId: string, intervalMs: number): Promise<string | null> {
  patch(paneId, { intervalMs });
  if (!entry(paneId).running) return null;
  try {
    await tauriService.pingMonitorUpdateInterval(paneId, intervalMs);
    return null;
  } catch (e) {
    return String(e);
  }
}

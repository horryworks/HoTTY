/**
 * The state of each Ping Monitor tab in this window, kept outside the pane.
 *
 * A tool pane is unmounted while its tab is hidden, but its backend monitor
 * keeps pinging. Keeping the state here lets the results arrive while the tab
 * is hidden, and lets an MCP client (ADR-028) read and drive a tab whether or
 * not it is on screen. Not persisted: a monitor does not outlive the app.
 *
 * Pure state only — the calls to the backend live in `utils/pingMonitorControl.ts`
 * (a store that imports tauriService poisons its test mocks).
 */
import { create } from 'zustand';
import { useSettingsStore } from './settingsStore';
import type { PingResult } from '../types/appTypes';

/** Results kept per target: the History column and the MCP summary. */
export const MAX_HISTORY = 60;

export interface PingMonitorEntry {
  targets: string[];
  intervalMs: number;
  running: boolean;
  /** Recording to CSV is wanted (it starts with the monitor). */
  logging: boolean;
  /** The latest result per target, from the last cycle. */
  latest: Map<string, PingResult>;
  /** The last MAX_HISTORY results per target, oldest first. */
  history: Map<string, PingResult[]>;
  /** The CSV file being written, once the backend names it. */
  logFileName: string | null;
}

/** A new tab starts with the targets and interval the last one used. */
export function freshPingMonitor(): PingMonitorEntry {
  const saved = useSettingsStore.getState().pingMonitorConfig;
  return {
    targets: saved.targets,
    intervalMs: saved.intervalMs,
    running: false,
    logging: false,
    latest: new Map(),
    history: new Map(),
    logFileName: null,
  };
}

interface PingMonitorStore {
  monitors: Map<string, PingMonitorEntry>;
  /** Change a tab's state; creates it first if it is new. */
  patch: (paneId: string, change: Partial<PingMonitorEntry>) => void;
  /** Take one cycle's results: a complete snapshot of the current targets. */
  applyResults: (paneId: string, results: readonly PingResult[]) => void;
  /** Forget a closed tab. */
  remove: (paneId: string) => void;
}

export const usePingMonitorStore = create<PingMonitorStore>()((set) => ({
  monitors: new Map(),

  patch: (paneId, change) =>
    set((s) => {
      const next = new Map(s.monitors);
      next.set(paneId, { ...(s.monitors.get(paneId) ?? freshPingMonitor()), ...change });
      return { monitors: next };
    }),

  applyResults: (paneId, results) =>
    set((s) => {
      // Results for a tab of another window, or one already closed.
      const cur = s.monitors.get(paneId);
      if (!cur) return s;
      // Rebuilt from the snapshot, so rows of removed targets drop out
      // instead of lingering with stale results.
      const latest = new Map<string, PingResult>();
      const history = new Map<string, PingResult[]>();
      for (const r of results) {
        latest.set(r.target, r);
        history.set(r.target, [...(cur.history.get(r.target) ?? []), r].slice(-MAX_HISTORY));
      }
      const next = new Map(s.monitors);
      next.set(paneId, { ...cur, latest, history });
      return { monitors: next };
    }),

  remove: (paneId) =>
    set((s) => {
      if (!s.monitors.has(paneId)) return s;
      const next = new Map(s.monitors);
      next.delete(paneId);
      return { monitors: next };
    }),
}));

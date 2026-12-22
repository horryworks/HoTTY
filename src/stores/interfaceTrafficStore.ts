/**
 * The state of each Interface Traffic tab in this window, kept outside the pane.
 *
 * Like the Ping Monitor's store: a tool pane is unmounted while its tab is
 * hidden, but its SNMP watcher keeps polling. Keeping the state here lets the
 * polls arrive while the tab is hidden, and lets an MCP client (ADR-028) read
 * and drive a tab whether or not it is on screen. Not persisted: a watcher
 * does not outlive the app.
 *
 * Pure state only — the calls to the backend live in
 * `utils/interfaceTrafficControl.ts` (a store that imports tauriService
 * poisons its test mocks). No secret is ever kept here.
 */
import { create } from 'zustand';
import type { SnmpDataPayload, SnmpVersion, SnmpWatcherStatusState } from '../types/appTypes';

/** How many polls of history each interface keeps for its graphs. */
export const TRAFFIC_HISTORY = 60;

/** One interface's recent rates, oldest first. `undefined` is a poll with no rate. */
export interface TrafficHistory {
  bpsIn: (number | undefined)[];
  bpsOut: (number | undefined)[];
}

/** What is being watched, for the device line and for MCP. */
export interface TrafficDevice {
  host: string;
  port: number;
  version: SnmpVersion;
  /** The host-tree host it was started from; '' = typed by hand. */
  hostId: string;
}

export interface TrafficMonitorEntry {
  /** A watcher was started (it may since have ended on its own: see `watcherState`). */
  started: boolean;
  /** The pane shows its connection form rather than the device view. */
  editing: boolean;
  /** The host-tree host chosen for the next start; '' = typed by hand. The rows belong to `device.hostId`. */
  hostId: string;
  device: TrafficDevice | null;
  intervalMs: number;
  /** The most recent complete snapshot, or null before the first poll lands. */
  snapshot: SnmpDataPayload | null;
  /** When `snapshot` arrived (ms since epoch), for the "next value in" countdown. */
  receivedAt: number | null;
  /** Recent rates per ifIndex. Cleared whenever the watcher (re)connects. */
  history: Map<number, TrafficHistory>;
  watcherState: SnmpWatcherStatusState | null;
  /** Message that came with a `connecting` / `error` transition. */
  watcherMessage: string | null;
}

export const DEFAULT_TRAFFIC_INTERVAL_MS = 10000;

export function freshTrafficMonitor(): TrafficMonitorEntry {
  return {
    started: false,
    editing: true,
    hostId: '',
    device: null,
    intervalMs: DEFAULT_TRAFFIC_INTERVAL_MS,
    snapshot: null,
    receivedAt: null,
    history: new Map(),
    watcherState: null,
    watcherMessage: null,
  };
}

interface InterfaceTrafficStore {
  monitors: Map<string, TrafficMonitorEntry>;
  /** Change a tab's state; creates it first if it is new. */
  patch: (paneId: string, change: Partial<TrafficMonitorEntry>) => void;
  /** Take one poll: a complete snapshot of the device's interfaces. */
  applyData: (payload: SnmpDataPayload) => void;
  /** Take a watcher lifecycle change. */
  applyStatus: (paneId: string, state: SnmpWatcherStatusState, message: string | null) => void;
  /** Forget a closed tab. */
  remove: (paneId: string) => void;
}

export const useInterfaceTrafficStore = create<InterfaceTrafficStore>()((set) => ({
  monitors: new Map(),

  patch: (paneId, change) =>
    set((s) => {
      const next = new Map(s.monitors);
      next.set(paneId, { ...(s.monitors.get(paneId) ?? freshTrafficMonitor()), ...change });
      return { monitors: next };
    }),

  applyData: (payload) =>
    set((s) => {
      // A poll for a tab of another window, or one already closed.
      const cur = s.monitors.get(payload.paneId);
      if (!cur) return s;
      // The snapshot is replaced, not merged: an interface that disappeared
      // (line card pulled, SVI deleted) must vanish rather than linger.
      let history = cur.history;
      // A poll that carried old rows over (the device did not answer) adds
      // nothing: repeating the last value would draw a flat line that looks
      // like real traffic.
      if (payload.staleForMs === undefined && payload.status !== 'error') {
        history = new Map();
        for (const row of payload.interfaces) {
          const prev = cur.history.get(row.ifIndex);
          history.set(row.ifIndex, {
            bpsIn: [...(prev?.bpsIn ?? []), row.bpsIn].slice(-TRAFFIC_HISTORY),
            bpsOut: [...(prev?.bpsOut ?? []), row.bpsOut].slice(-TRAFFIC_HISTORY),
          });
        }
      }
      const next = new Map(s.monitors);
      next.set(payload.paneId, { ...cur, snapshot: payload, receivedAt: Date.now(), history });
      return { monitors: next };
    }),

  applyStatus: (paneId, state, message) =>
    set((s) => {
      const cur = s.monitors.get(paneId);
      if (!cur) return s;
      const change: Partial<TrafficMonitorEntry> = { watcherState: state, watcherMessage: message };
      if (state === 'connecting') {
        // A new connection may be a different device: its ifIndex 1 is not
        // the old one's, so start the graphs and the table over.
        Object.assign(change, { history: new Map(), snapshot: null, receivedAt: null });
      }
      const next = new Map(s.monitors);
      next.set(paneId, { ...cur, ...change });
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

/**
 * The host-tree host the tab's rows came from ('' = none). Not `hostId`, which
 * already names the next host while the last device's rows are still here. A tab
 * that never watched anything has no rows, so it names the host tried.
 */
export function watchedHostId(e: TrafficMonitorEntry | undefined): string {
  return e?.device ? e.device.hostId : (e?.hostId ?? '');
}

/** The watcher ends on its own when it cannot connect, so "running" is what was started minus what the backend says has ended. */
export function isTrafficRunning(e: TrafficMonitorEntry | undefined): boolean {
  return !!e && e.started && e.watcherState !== 'error' && e.watcherState !== 'stopped';
}

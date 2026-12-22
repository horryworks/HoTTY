import { tauriService } from '../services/tauriService';
import { useInterfaceTrafficStore } from '../stores/interfaceTrafficStore';
import type { SnmpConfig } from '../types/appTypes';

/**
 * Start, stop and re-time an Interface Traffic tab's SNMP watcher — the one
 * path for both the pane's buttons and an MCP client, so the pane shows
 * whatever either did. Each returns an error message, or null.
 *
 * `config` carries the SNMP secrets in plaintext for this one call; nothing of
 * it but the address is kept in the store.
 */
export async function startInterfaceTraffic(
  paneId: string,
  config: SnmpConfig,
  intervalMs: number,
  hostId: string,
): Promise<string | null> {
  const store = useInterfaceTrafficStore.getState();
  // The tab must be known before the watcher's first event. What it watches is
  // written only once the start succeeds: a refused start leaves the old
  // watcher polling, and its rows must keep the old device's name. A tab that
  // never watched anything has no rows to mislabel, so it shows the host tried.
  const watchedBefore = !!store.monitors.get(paneId)?.device;
  store.patch(paneId, watchedBefore ? {} : { hostId, intervalMs });
  try {
    await tauriService.snmpWatcherStart(paneId, config, intervalMs);
  } catch (e) {
    return String(e);
  }
  useInterfaceTrafficStore.getState().patch(paneId, {
    hostId,
    device: { host: config.host, port: config.port, version: config.version, hostId },
    intervalMs,
    started: true,
    editing: false,
  });
  return null;
}

export async function stopInterfaceTraffic(paneId: string): Promise<string | null> {
  try {
    await tauriService.snmpWatcherStop(paneId);
  } catch (e) {
    return String(e);
  }
  useInterfaceTrafficStore.getState().patch(paneId, { started: false });
  return null;
}

/** Change the poll interval; a running watcher takes it at once. */
export async function setInterfaceTrafficInterval(paneId: string, intervalMs: number, running: boolean): Promise<string | null> {
  useInterfaceTrafficStore.getState().patch(paneId, { intervalMs });
  if (!running) return null;
  try {
    await tauriService.snmpWatcherUpdateInterval(paneId, intervalMs);
  } catch (e) {
    return String(e);
  }
  return null;
}

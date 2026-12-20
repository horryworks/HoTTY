import { useEffect } from 'react';
import { tauriService } from '../services/tauriService';
import { useInterfaceTrafficStore } from '../stores/interfaceTrafficStore';
import { logError } from '../utils/logger';
import i18n from '../i18n';

/**
 * Feeds every Interface Traffic tab of this window from the backend's SNMP
 * watcher events. Mounted once per window (App), not per pane: a hidden tab is
 * unmounted but its watcher keeps polling, and its results must still arrive —
 * for the pane when it is shown again and for an MCP client meanwhile.
 *
 * The backend sends each event to every window; the store ignores tabs it
 * does not have.
 */
export function useInterfaceTrafficFeed(): void {
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    // If the effect was torn down while a subscribe was in flight, unlisten
    // at once instead of leaking the listener.
    const track = (fn: () => void) => (cancelled ? fn() : unlisteners.push(fn));

    const setup = async () => {
      track(
        await tauriService.onSnmpWatcherData((p) => {
          useInterfaceTrafficStore.getState().applyData(p);
        }),
      );
      track(
        await tauriService.onSnmpWatcherStatus((p) => {
          useInterfaceTrafficStore.getState().applyStatus(p.paneId, p.state, p.message ?? null);
        }),
      );
    };
    setup().catch((e) => {
      logError('InterfaceTraffic', i18n.t('notifications.errors.trafficListener'), e);
    });

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);
}

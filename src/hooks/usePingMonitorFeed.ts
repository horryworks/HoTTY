import { useEffect } from 'react';
import { tauriService } from '../services/tauriService';
import { usePingMonitorStore } from '../stores/pingMonitorStore';
import { logError } from '../utils/logger';
import i18n from '../i18n';

/**
 * Feeds every Ping Monitor tab of this window from the backend's events.
 * Mounted once per window (App), not per pane: a hidden tab is unmounted but
 * its monitor keeps running, and its results must still arrive — for the
 * pane when it is shown again and for an MCP client meanwhile.
 *
 * The backend sends each event to every window; the store ignores tabs it
 * does not have.
 */
export function usePingMonitorFeed(): void {
  useEffect(() => {
    let cancelled = false;
    const unlisteners: Array<() => void> = [];
    // If the effect was torn down while a subscribe was in flight, unlisten
    // at once instead of leaking the listener.
    const track = (fn: () => void) => (cancelled ? fn() : unlisteners.push(fn));

    const setup = async () => {
      track(
        await tauriService.onPingMonitorData((p) => {
          usePingMonitorStore.getState().applyResults(p.sessionId, p.results);
        }),
      );
      track(
        await tauriService.onPingMonitorLogFile((p) => {
          const store = usePingMonitorStore.getState();
          if (store.monitors.has(p.sessionId)) store.patch(p.sessionId, { logFileName: p.fileName });
        }),
      );
    };
    setup().catch((e) => {
      logError('PingMonitor', i18n.t('notifications.errors.pingMonitorListener'), e);
    });

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);
}
